# GIXO Architecture & Implementation Plan

> **For agentic workers:** Implementing sequentially with TDD & verification gates across Phases 2–5 inside `https://github.com/thasan05/Project-Global-Internet-Exchange-Observatory-GIXO-`.

**Goal:** Build and deploy the Global Internet Exchange Observatory (GIXO) — a continuously ingesting, strictly factual global IXP monitoring and historical research platform backed by Neon PostgreSQL, Next.js App Router, Vercel, and GitHub Actions scheduled ingestion.

**Architecture:**
- **Database:** Dedicated Neon PostgreSQL 17 instance (`gixo`, `aws-us-east-1`) managed via Drizzle ORM + SQL migrations, with B-tree composite time-series indexes, GIN full-text/JSONB indexes, unique deduplication keys, and strict UTC `timestamptz` columns. (Neon chosen over Supabase because the organization reached its 2-project free-tier limit.)
- **Modular Ingestion Engine (`src/lib/ingestion/`):** Adapter-based TypeScript workers implementing `discover()`, `validate()`, `fetch()`, `normalize()`, `store()`, and `getHealth()`, protected by rate-limiting, timeouts, exponential backoff, circuit breakers, and Zod validation.
- **Persistent Cloud Scheduling:** GitHub Actions cron workflow (`.github/workflows/ingest.yml` every 15 minutes) + Vercel Cron endpoints (`/api/cron/traffic`, `/api/cron/directory`) executing server-side ingestion directly into Neon PostgreSQL independently of any browser session or local PC.
- **Frontend & Live Telemetry (`src/app/`):** Next.js 16 + TypeScript + Tailwind CSS v4 + Framer Motion in a dark-first Precision Obsidian/Navy design system, featuring SSE live telemetry updates (`/api/stream/telemetry`), an interactive Natural Earth world map (`world-atlas`), custom multi-series SVG/Canvas charts with explicit gap handling, and 8 core navigation views.

**Tech Stack:** Next.js 16 (App Router), TypeScript, Tailwind CSS v4, Framer Motion, `pg` + Drizzle ORM, Zod, `lucide-react`, `topojson-client` + `world-atlas`, Vitest, Vercel, GitHub Actions.

**Spec:** User prompt Sections 1–14 + [Source Capability Matrix](../../research/source-capability-matrix.md)

## Global Constraints

- **Zero mock data / simulated metrics / random numbers:** Unavailable values display `N/A`.
- **Unit & timestamp hygiene:** Store all rates in `bps` (`bigint`), all timestamps in UTC (`timestamptz`), preserve raw source attribution (`source_id`, `raw_unit`, `measurement_type`).
- **No synthetic inflation:** Never add inbound+outbound as unique internet traffic, never compute traffic from capacity, never interpolate gaps as observed traffic, never treat unmonitored exchanges as `0 bps`.
- **Classification integrity:** Only mark `LIVE` when actual traffic measurements exist within the live freshness window (<= 60 min); `RECENT` (<= 7 days), `HISTORICAL` (> 7 days), `METADATA_ONLY`, `UNAVAILABLE`, `UNKNOWN`.
- **Repository boundary:** All project files live inside the GitHub repository (`thasan05/Project-Global-Internet-Exchange-Observatory-GIXO-`), never leaving files or background jobs on the user's PC.

## Review Focus

1. **Unit conversion errors:** IXP Manager Grapher JSON (`type=log`) already outputs `bps` (verified in `Mrtg.php`), whereas PCH outputs `kbps` (`* 1000`) and PeeringDB/IX-F port speeds are `Mbps` (`* 1e6`). Unit tests must pin every adapter's multiplier.
2. **Stale / dead / all-zero feeds misclassified as LIVE:** Endpoints returning HTTP 200 with 2016 timestamps (`exchange7.net`) or all-zero unused switch ports (`ninja-ix` unused IDs) must be classified `HISTORICAL` / `ZERO_READING` rather than `LIVE`.
3. **Duplicate exchanges & double-counting:** Merging Euro-IX IXPDB, PeeringDB, PCH, and DE-CIX by `peeringdb_id`, `ixpdb_id`, `pch_id`, and canonical name+country+city without double-counting multi-feed IXPs in global totals.
4. **Directional vs aggregate-only feeds:** DE-CIX provides aggregate `total_bps` (`inbound_bps = NULL`, `outbound_bps = NULL`), while IXP Manager provides directional `inbound_bps` and `outbound_bps`. UI and aggregation queries must handle NULL directional fields cleanly without inventing 50/50 splits.
5. **Auth-gated / failing sources (`401` ISOC Pulse, `403` DE-CIX locations, timeouts on `sthix.net`):** Never silently dropped; persisted to `data_sources` + `ingestion_logs` with `last_error`, HTTP status, latency, and circuit-breaker state.

---

### Task 1: Database Schema & Connection Pool (`src/db/`)
- Create SQL schema migration & Drizzle schema (`exchanges`, `data_sources`, `traffic_measurements`, `exchange_metadata`, `ixp_networks`, `as_networks`, `ingestion_logs`, `daily_traffic_rollups`).
- Add composite indexes `(exchange_id, timestamp DESC)`, `(timestamp DESC)`, partial index on `status = 'LIVE'`, GIN search indexes, and unique constraint `(exchange_id, source_id, timestamp)` for idempotent ingestion upserts.
- Apply schema directly to Neon `gixo` and verify with live SQL queries.

### Task 2: Ingestion Framework, Reliability & Verified Adapters (`src/lib/ingestion/`)
- Core types, freshness classifier, region/continent mapper (7 required regions: `Asia Pacific`, `Europe`, `North America`, `South America`, `Africa`, `Middle East`, `Oceania`), HTTP client with timeout, retry + exponential backoff, token-bucket rate limiter, and circuit breaker.
- Implement adapters: `IxpdbAdapter`, `PeeringDbAdapter`, `PchAdapter`, `IxfJsonAdapter`, `IxpManagerGrapherAdapter`, `DecixTrafficAdapter`, `IsocPulseAdapter`, `CaidaRipeEnrichmentAdapter`, plus automated discovery/probing engine (`exploreSources()`).
- Write Vitest unit tests verifying unit conversions, deduplication, classification, and failure handling.

### Task 3: Initial Ingestion & Data Validation CLI/API (`scripts/ingest.ts`, `src/app/api/`)
- Run full directory discovery + traffic ingestion against Neon `gixo`, audit inserted counts, verify zero synthetic data, verify timestamp/unit accuracy, and commit ingestion verification report.
- Build Next.js API routes: `/api/overview`, `/api/exchanges`, `/api/exchanges/[id]`, `/api/analytics`, `/api/networks`, `/api/sources`, `/api/sources/[id]/test`, `/api/sources/explore`, `/api/research`, `/api/research/export.csv`, `/api/health`, `/api/search`, `/api/stream/telemetry`, `/api/cron/traffic`, `/api/cron/directory`.

### Task 4: High-Craft Observatory UI (`src/app/`)
- Precision Obsidian/Navy dark-first palette (`#070b12` ground, `#0d1320` surface, emerald/amber/red status signals, `Geist`/`JetBrains Mono` typography with `tabular-nums`, `modern-web-guidance` compliant navbar, responsive sortable tables, and browser UI theming).
- Build all 8 top-level pages + `/exchanges/[id]` detail page + global `⌘K` search + custom interactive world map + gap-aware time-series charts + live telemetry ticker.

### Task 5: Testing, Production Deployment & Autonomous Ingestion Verification
- Run Vitest suite, TypeScript check, ESLint, Next.js production build, and live headless browser checks (desktop + mobile).
- Push complete repo + `.github/workflows/ingest.yml` to GitHub, deploy to Vercel with Neon `DATABASE_URL`, run production ingestion, verify live Vercel deployment renders genuine collected telemetry, and remove temporary local clone.
