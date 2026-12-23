# Architecture

```
                 ┌──────────────────────── public providers ────────────────────────┐
                 │ PeeringDB · IXPDB · PCH · IX-F exports · IXP Manager · DE-CIX ·  │
                 │ ISOC Pulse (token)                                                │
                 └───────────────▲──────────────────────────────▲───────────────────┘
                                 │ HTTPS (server-side only)     │
        ┌────────────────────────┴───────────┐                  │
        │ Ingestion worker (scripts/ingest.ts)│                  │ on-demand Test / Refresh
        │  • GitHub Actions cron (default)    │                  │ (admin token, rate-limited)
        │  • or `npm run worker` on any host  │                  │
        └────────────────┬───────────────────┘                  │
                         │ SQL                                   │
                ┌────────▼──────────┐        SQL      ┌──────────┴────────────┐
                │ PostgreSQL         │◄───────────────│ Next.js app (Vercel)   │──► browser
                │ (Neon / Supabase)  │   read-only    │ server components + API│
                └────────────────────┘                └───────────────────────┘
```

**Why this shape.** Vercel functions cannot run continuously, so ingestion lives outside the web app. The default worker is a GitHub Actions schedule: it needs no extra hosting, runs in GitHub's cloud, and has unrestricted outbound internet. For tighter timing, the same code runs as a long-lived process (`npm run worker`) on any small host (Fly.io, Railway, a VM). The browser never calls providers; every page is rendered from the database.

Redis was considered and left out: request deduplication, rate limiting and circuit-breaker state are per-run and persisted in PostgreSQL (`data_sources`), which is enough at this scale.

## Repository layout

| Path | Purpose |
|---|---|
| `src/lib/ingestion/types.ts` | `SourceAdapter` interface and shared types |
| `src/lib/ingestion/http.ts` | HTTP client: timeouts, retries with exponential backoff, per-host spacing, 429 `Retry-After`, request deduplication, request counting |
| `src/lib/ingestion/pipeline.ts` | Runs one source: circuit breaker → fetch → validate → normalize → store → health; failure classification and logging |
| `src/lib/ingestion/runner.ts` | Job definitions (`directory`, `traffic`, `history`, `all`) and the adapter registry |
| `src/lib/ingestion/adapters/*.ts` | One adapter per provider |
| `src/lib/ingestion/resolve.ts` | Entity resolution onto canonical exchanges |
| `src/lib/ingestion/freshness.ts` | Per-provider freshness thresholds and status classification |
| `src/lib/ingestion/units.ts` | Unit conversions, all to bits/s |
| `src/lib/ingestion/aggregate.ts` | Status refresh, daily/monthly aggregates, availability snapshots, fine-sample pruning |
| `src/lib/ingestion/store.ts` | Idempotent upserts, logs, raw responses |
| `src/lib/queries.ts` | Every read query used by pages and API routes |
| `src/lib/reports/facts.ts` | Weekly report: computes every fact, with its sentence and the stored rows behind it |
| `src/lib/reports/rewrite.ts` | Weekly report: optional AI rewording and the checks that reject unsupported sentences |
| `src/lib/reports/weekly.ts` | Weekly report: generate, store, read, review |
| `src/app/` | Next.js App Router pages and `/api/*` routes |
| `db/migrations/` | Plain SQL migrations, applied in order by `npm run db:migrate` |
| `scripts/ingest.ts` | Worker / CLI entry point |
| `scripts/verify-data.ts` | Data invariants report (used by CI) |
| `scripts/weekly-report.ts` | Generates the weekly report |
| `scripts/record-fixtures.ts` | Records real provider responses, with provenance, as test fixtures |
| `scripts/audit/` | The original endpoint audit scripts and their raw results |

## Adapter interface

```ts
interface SourceAdapter<Raw, Norm> {
  provider: string;
  settings: { timeoutMs; retries; refreshIntervalSeconds; authRequired };
  discover(ctx): Promise<SourceDescriptor[]>;   // which endpoints exist (may read the DB)
  fetch(ctx, source): Promise<HttpResponse[]>;   // raw responses
  validate(responses, source): Raw;              // zod schema validation, throws SourceError("schema")
  normalize(raw, source, ctx): Norm;             // units → bps, timestamps → UTC, drop placeholders
  store(ctx, source, norm): Promise<StoreResult>;// idempotent writes
  getHealth(ctx): Promise<SourceHealth[]>;
}
```

Each stored source (`data_sources`) carries its endpoint, auth requirement, refresh interval, last success, last error, last HTTP status, average latency, health (`healthy`, `degraded`, `stale`, `failing`, `restricted`), verification state and circuit-breaker state.

**Discovery is data-driven.** Only the directory providers are fixed. Traffic and member sources are found at runtime: IXPDB's traffic registry and IX-F URLs, PeeringDB `url_stats` (IXP Manager links rewritten to their JSON form), and DE-CIX location pages. New exchanges that start publishing appear on the next daily directory run.

### Adding a source

1. Create `src/lib/ingestion/adapters/<name>.ts` implementing `SourceAdapter`.
2. Add its freshness thresholds to `THRESHOLDS` in `freshness.ts` if it produces traffic.
3. Register it in `adaptersFor()` in `runner.ts` (and `adapterForSource()` if it supports on-demand refresh).
4. Record a real response with `scripts/record-fixtures.ts` and write tests against it.
5. Add it to `docs/DATA_SOURCE_AUDIT.md`.

## Data model

All timestamps are `timestamptz` in UTC; all rates are `bigint` bits/s.

| Table | Contents |
|---|---|
| `exchanges` | Canonical exchanges: name, operator, country, city, region, coordinates, website, stored status, latest traffic time |
| `exchange_source_refs` | Provider id → canonical exchange, with the match method used |
| `exchange_aliases` | Names and normalised names, for strict matching |
| `exchange_locations` | Facilities and coordinates per exchange |
| `networks`, `autonomous_systems` | PeeringDB networks and ASNs |
| `exchange_members` | Membership per exchange and ASN, with port speed and source |
| `data_sources` | Every endpoint, its configuration and its health |
| `traffic_measurements` | Real samples: exchange, source, timestamp, interval, inbound, outbound, total, peaks, measurement type, quality flags. Unique on `(exchange_id, source_id, ts, interval_seconds)`; inserts never overwrite. |
| `exchange_metadata` | Dated metadata observations (participant counts, provisioned capacity, MANRS) |
| `daily_aggregates`, `monthly_aggregates` | Derived from measurements only; kept separate from them |
| `availability_snapshots` | Daily count of exchanges per region and status (starts at first ingestion; not backfilled) |
| `ingestion_jobs`, `ingestion_logs` | Every job run and every warning/error |
| `source_raw_responses` | Latest raw response per source (excerpt, size, SHA-256), for the read-only viewer |
| `weekly_reports` | One row per week: the computed facts with their evidence, and an optional AI-worded draft with its review status |
| `ai_requests` | One row per Claude API request, counted against the monthly cap |
| `exchanges_now` (view) | `exchanges` with status downgraded at read time when the newest sample has aged out. All read paths use it. |

Migrations: `0001_init.sql` (schema), `0002_availability_snapshots.sql`, `0003_exchanges_now.sql`, `0004_database_timezone_utc.sql`, `0005_weekly_reports.sql`.

**Connections.** `src/lib/db.ts` picks the pooled `DATABASE_URL` for web requests and the direct `DATABASE_URL_UNPOOLED` for scripts (migrations, worker, verification). The default driver is node-postgres (on Vercel its pool is attached with `attachDatabasePool`); `GIXO_DB_DRIVER=neon-websocket` switches to Neon's serverless driver over port 443.

## Scheduling

| Job | Schedule (GitHub Actions) | Work |
|---|---|---|
| `traffic` | every 15 min | IXP Manager `day`, DE-CIX `2days`, status refresh, aggregates for the last 2 days |
| `directory` | daily 02:23 UTC | PeeringDB, IXPDB, PCH, DE-CIX discovery, IX-F, ISOC Pulse, status refresh |
| `history` | daily, after directory | IXP Manager week/month/year, DE-CIX 1month/1year, aggregates, pruning |
| weekly report | Mondays 05:47 UTC | Facts for the last complete week, optional AI wording as a draft |

GitHub's scheduler is best-effort: runs can start several minutes late, and GitHub disables schedules in repositories with no activity for 60 days. Late runs can briefly push exchanges from LIVE to RECENT, which is the honest outcome. For consistently fresh data, run `npm run worker` on a persistent host instead.

## Testing

- **Unit:** unit conversions, timestamp handling, freshness classification, HTTP retry/backoff/429/timeout/circuit behaviour.
- **Integration:** the full runner against a real PostgreSQL (PGlite) with stubbed provider responses, covering unavailable APIs, timeouts, malformed JSON, missing fields, stale and all-zero feeds, duplicates and partial outages.
- **Weekly report:** facts against a seeded history, every evidence row looked up again, and a stubbed model that invents figures, cites unknown facts, refuses or fails. No test calls the Claude API.
- **Recorded responses:** `tests/fixtures/recorded/` holds real responses captured by CI, each with provenance. The IXPDB regression test replays the real provider list.
- **Live verification (CI):** every push runs the pipeline against the real providers and checks invariants (no negative rates, no future timestamps, no split aggregates, no synthetic totals, LIVE only with a sample < 30 min old, no PeeringDB exchanges merged).
