# Global Internet Exchange Observatory (GIXO)

*Measuring the infrastructure behind the internet.*

GIXO collects, stores and visualises publicly available data about Internet Exchange Points (IXPs) worldwide: which exchanges exist, where they are, who is connected, and, where the operator publishes it, how much traffic actually flows through them.

Every number comes from a stored, timestamped record with a named source. If something is not known it is shown as **N/A**. GIXO generates no traffic values, no simulated history, and does not count unmonitored exchanges as zero. The traffic it shows is the traffic of a **published sample** of exchanges, not of the internet as a whole. See [Methodology](docs/METHODOLOGY.md).

## What it does

- **Discovers exchanges** from PeeringDB, Euro-IX IXPDB and Packet Clearing House, merging records only on strict evidence (shared PeeringDB id, or exact name + country + city).
- **Discovers traffic feeds** automatically: IXP Manager grapher endpoints (from IXPDB's registry and PeeringDB `url_stats`) and DE-CIX location APIs.
- **Ingests real measurements** every 15 minutes and history (week, month, year) daily, in bits/s, UTC, with source attribution and measurement type.
- **Classifies every exchange** as LIVE, RECENT, HISTORICAL, METADATA ONLY, UNAVAILABLE or UNKNOWN, by the age of its newest real sample. A responding API alone never makes an exchange LIVE.
- **Tracks source health:** response time, HTTP status, errors, circuit breakers, raw responses and logs per endpoint.
- **Dashboard:** overview, world map, exchange directory and profiles, traffic analytics (1 h to 1 y), autonomous systems, data sources, research with CSV export, system health and methodology.

## Verified status

From the CI live-verification run of **2026-12-03 04:47 UTC** (commit `3f96a59`; real providers, throw-away database; full report, logs and database dump on the [`ci-evidence`](https://github.com/thasan05/Project-Global-Internet-Exchange-Observatory-GIXO-/tree/ci-evidence) branch):

| | |
|---|---|
| Canonical exchanges | 1,811 (1,399 with coordinates) |
| Memberships / distinct ASNs | 84,907 / 21,397 |
| Data sources discovered / verified | 387 / 285 (72 IXP Manager traffic feeds, 25 DE-CIX locations, 285 IX-F exports) |
| Traffic measurements stored | 95,839, covering **68 exchanges** with measured time series (back to 2015 where operators publish it) |
| LIVE at run time | **60 exchanges** in 29 countries, e.g. DE-CIX Frankfurt, GNM-IX, NAPAfrica Johannesburg, FL-IX, LONAP, INEX, BCIX, BKNIX, CRIX, UIXP |
| Invariant checks | 9 of 9 passed |

The previous run (2026-12-02) had only 15 LIVE exchanges because the IXPDB step failed on duplicate PeeringDB ids in IXPDB's own data, so most IXP Manager feeds were never discovered. That was fixed on 2026-12-03, with a regression test that replays the real IXPDB response.

## Stack

Next.js 16 (App Router) · TypeScript · Tailwind CSS 4 · Framer Motion · d3-geo world map · PostgreSQL (`pg`) · Zod · Vitest + PGlite · GitHub Actions (scheduled worker + live verification) · Vercel.

## Quick start

```bash
npm ci
cp .env.example .env.local   # set DATABASE_URL
npm run db:migrate
npm run ingest -- --job directory
npm run ingest -- --job traffic
npm run dev
```

| Command | Purpose |
|---|---|
| `npm test` | Unit + integration tests (real PostgreSQL via PGlite) |
| `npm run typecheck` | TypeScript |
| `npm run ingest -- --job directory\|traffic\|history\|all` | Run one ingestion job |
| `npm run worker` | Long-running worker |
| `npm run verify:data` | Data invariants report |
| `npm run fixtures:record` | Record real provider responses as fixtures |

## Documentation

- [Architecture](docs/ARCHITECTURE.md): components, data model, adapters, scheduling
- [Data source audit](docs/DATA_SOURCE_AUDIT.md): every provider, endpoint, auth, limits, licence and verification result
- [Methodology](docs/METHODOLOGY.md): normalisation, units, freshness, coverage and bias (also rendered at `/methodology`)
- [Deployment](docs/DEPLOYMENT.md): database, worker, Vercel, and what is still to do

## Outstanding work and known limitations

- **Not yet deployed.** A production `DATABASE_URL` and a Vercel project are needed; see [Deployment](docs/DEPLOYMENT.md).
- **Internet Society Pulse** needs an API token (`ISOC_PULSE_API_TOKEN`).
- **DE-CIX** publishes totals only (no in/out). Some locations return 403, and the 1-year series returned 403 when recorded.
- **Large exchanges without open feeds** (AMS-IX, LINX, IX.br and others) are METADATA ONLY; GIXO does not scrape graph images.
- **GitHub Actions scheduling** is best-effort; use a persistent worker for steadier LIVE status.
- **Source health** reflects a source's most recent call, so a failing history period can mark a location restricted even when its live series works.
- **Published glitches are kept as published.** Operator feeds occasionally contain single-sample counter spikes (e.g. one GNM-IX 5-minute point at 30.7 Tbps inbound vs 5.2 Tbps outbound, between samples of ~13 Tbps). GIXO stores what the source published and does not yet flag these, so "peak" values can be inflated by them. Spike flagging (kept, but excluded from peaks) is the next planned improvement.

## Licences and attribution

Data from PeeringDB, Euro-IX IXPDB, exchange operators (IX-F exports, IXP Manager, DE-CIX) and Packet Clearing House. PCH data is used under CC BY-NC-SA 3.0 Unported for non-commercial research.
