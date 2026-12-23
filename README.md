# Global Internet Exchange Observatory (GIXO)

*Measuring the infrastructure behind the internet.*

GIXO collects, stores and visualises publicly available data about Internet Exchange Points (IXPs) worldwide: which exchanges exist, where they are, who is connected, and, where the operator publishes it, how much traffic actually flows through them.

Every number comes from a stored, timestamped record with a named source. If something is not known it is shown as **N/A**. GIXO generates no traffic values, no simulated history, and does not count unmonitored exchanges as zero. The traffic it shows is the traffic of a **published sample** of exchanges, not of the internet as a whole. See [Methodology](docs/METHODOLOGY.md).

> **In one line:** GIXO automatically collects public data on internet exchanges worldwide, stores it in a Neon Postgres database, and shows it on a dashboard. Every number is real and timestamped, and a separate GitHub check re-tests the pipeline against live sources on every change.

## How it works

An Internet Exchange Point (IXP) is a place where networks connect and swap traffic directly. GIXO collects what IXPs and IXP registries publish, stores it, and shows it.

```mermaid
flowchart TD
    A["Public data sources<br/>PeeringDB · IXPDB · PCH · DE-CIX · IXP Manager"] --> B
    B["Scheduled ingestion<br/>GitHub Actions · several times a day"] --> C
    C[("Neon database<br/>Postgres · stores everything")] --> D
    D["Website<br/>Next.js on Vercel · reads only"] --> E(["Visitors"])

    F["Live verification<br/>GitHub Actions · on every push"] -.-> G[("Temporary database<br/>thrown away after the test")]
    A -.-> F
```

The solid path is the running system. The dotted path is a safety check that never touches the real database.

### The four parts

| Part | What it does | Where |
|---|---|---|
| **Data sources** | GIXO owns no data. PeeringDB, Euro-IX IXPDB and Packet Clearing House provide the list of exchanges, locations and members. DE-CIX and exchanges running IXP Manager publish live traffic. | External, public |
| **Ingestion** | Fetches each source, validates the response, converts units to bits/s and times to UTC, and saves it. One small *adapter* per source, so new sources plug in without rewriting anything. | `src/lib/ingestion/`, run by GitHub Actions |
| **Database** | Holds exchanges, members, every traffic measurement, and a health record per source (responded? how fast? what error?). | Neon Postgres |
| **Website** | Reads the database and shows it: overview, world map, exchange profiles, traffic charts, data sources, system health, methodology. Visitors never call the data sources directly. | `src/app/`, Vercel |

### The GitHub workflows

The Actions tab shows many different run names because GitHub labels each run with the commit message or pull request title that triggered it. Every run belongs to one of a few workflows:

| Workflow | When it runs | What it does | Touches the real database? |
|---|---|---|---|
| **Scheduled ingestion** ([`ingest.yml`](.github/workflows/ingest.yml)) | Asked for every 15 min (`traffic`), but GitHub delays and drops scheduled runs: in December 2026 it ran about 4 times a day, so exchanges are LIVE only for half an hour after each run. Daily at 02:23 UTC (`directory` + `history`), or by hand via **Run workflow** | The real worker. Fetches fresh data and writes it to Neon using the `DATABASE_URL` repository secret. | **Yes** |
| **Live verification** ([`live-verification.yml`](.github/workflows/live-verification.yml)) | Every push to `main` or `gixo-build` | Starts a temporary empty database, runs the full ingestion against the real sources, and checks nine rules (no negative traffic, no future timestamps, nothing LIVE without a sample under 30 min old, no two exchanges merged into one…). Publishes the report to the `ci-evidence` branch, then discards the database. | No |
| **CI** ([`ci.yml`](.github/workflows/ci.yml)) | Every pull request and every push to `main` | Type check, unit and integration tests, production build. No secrets, no live sources. | No |

Manual ingestion jobs:

| Job | Fetches |
|---|---|
| `directory` | Exchange list, locations, members, discovery of traffic feeds (run this first on an empty database) |
| `history` | Week / month / year traffic history, then daily and monthly summaries |
| `traffic` | The latest 5-minute traffic samples |

A run marked *cancelled* was replaced by a newer push. A job marked *partial* finished, but a few individual feeds refused or timed out; those are listed on the site's Data Sources page.

### Weekly report

The **Weekly report** workflow ([`weekly-report.yml`](.github/workflows/weekly-report.yml)) runs every Monday and stores a "what changed" report for the week before: new and delisted exchanges, membership changes, traffic records and sources that went stale. It appears at `/reports`, and every sentence links to the stored records it was computed from. No AI is needed. If `ANTHROPIC_API_KEY` is set, Claude may reword the sentences; the server checks each one against the facts, and a person has to approve the result before visitors see it. See [Methodology, section 10](docs/METHODOLOGY.md).

### Branches

| Branch | Purpose |
|---|---|
| `main` | The official version. Scheduled ingestion runs from here; the website deploys from here. |
| `gixo-build` | Development branch. Changes are pushed here, then merged into `main` with a pull request. |
| `ci-evidence` | Not code: the reports, recorded provider responses and database snapshot written by Live verification. |

### Pull request history

| PR | Direction | What it did |
|---|---|---|
| #1 | `gixo-build` → `main` | Brought the whole application into `main` (before this, `main` held only the research documents). |
| #2 | `main` → `gixo-build` | Merged in the opposite direction by mistake. Harmless; it only updated the development branch. |
| #3 | `gixo-build` → `main` | Brought the Neon database wiring into `main`. After this, scheduled ingestion ran successfully against Neon. |

### How the project was built

1. **Researched the data first.** Tested every candidate source live and recorded what each really provides, and what it doesn't ([data source audit](docs/DATA_SOURCE_AUDIT.md)).
2. **Built the system:** database schema, one adapter per source, the ingestion job, the website, 40 automated tests.
3. **Verified on real data** through the Live verification workflow, and fixed what it exposed:
   - IXPDB lists a few exchanges twice, which crashed the import. Fixing it raised live exchanges from 15 to about 60.
   - The site could keep showing LIVE after data went stale. It now re-checks freshness on every page load.
4. **Moved to Neon:** linked with the Neon CLI (`neon.ts`). The website uses Neon's pooled connection; the ingestion job uses the direct one.
5. **Filled the production database** from GitHub Actions.

## What it does

- **Discovers exchanges** from PeeringDB, Euro-IX IXPDB and Packet Clearing House, merging records only on strict evidence (shared PeeringDB id, or exact name + country + city).
- **Discovers traffic feeds** automatically: IXP Manager grapher endpoints (from IXPDB's registry and PeeringDB `url_stats`) and DE-CIX location APIs.
- **Ingests real measurements** several times a day (each run also fills in the 5-minute samples since the last one) and history (week, month, year) daily, in bits/s, UTC, with source attribution and measurement type.
- **Classifies every exchange** as LIVE, RECENT, HISTORICAL, METADATA ONLY, UNAVAILABLE or UNKNOWN, by the age of its newest real sample. A responding API alone never makes an exchange LIVE.
- **Tracks source health:** response time, HTTP status, errors, circuit breakers, raw responses and logs per endpoint.
- **Dashboard:** overview, world map, exchange directory and profiles, traffic analytics (1 h to 1 y), autonomous systems, data sources, research with CSV export, weekly reports, system health and methodology.

## Verified status

**Production database (Neon)**, after the first scheduled ingestion runs on 2026-12-03: 1,811 exchanges, 106,511 traffic measurements, 68 exchanges with measured traffic history, 84,932 memberships, 387 data sources tracked, 48 exchanges LIVE at the time of checking.

**Live verification (CI)**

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
| `npm run report:weekly` | Generate the weekly "what changed" report |
| `npm run fixtures:record` | Record real provider responses as fixtures |

## Documentation

- [Architecture](docs/ARCHITECTURE.md): components, data model, adapters, scheduling
- [Data source audit](docs/DATA_SOURCE_AUDIT.md): every provider, endpoint, auth, limits, licence and verification result
- [Methodology](docs/METHODOLOGY.md): normalisation, units, freshness, coverage and bias (also rendered at `/methodology`)
- [Deployment](docs/DEPLOYMENT.md): database, worker, Vercel, and what is still to do

## Outstanding work and known limitations

- **Website not yet on Vercel.** The Neon database is live and being filled; the Vercel project still needs to be created with the pooled `DATABASE_URL`. See [Deployment](docs/DEPLOYMENT.md).
- **Internet Society Pulse** needs an API token (`ISOC_PULSE_API_TOKEN`).
- **DE-CIX** publishes totals only (no in/out). Some locations return 403, and the 1-year series returned 403 when recorded.
- **Large exchanges without open feeds** (AMS-IX, LINX, IX.br and others) are METADATA ONLY; GIXO does not scrape graph images.
- **GitHub Actions scheduling** is best-effort; use a persistent worker for steadier LIVE status.
- **Source health** reflects a source's most recent call, so a failing history period can mark a location restricted even when its live series works.
- **Published glitches are kept as published.** Operator feeds occasionally contain single-sample counter spikes (e.g. one GNM-IX 5-minute point at 30.7 Tbps inbound vs 5.2 Tbps outbound, between samples of ~13 Tbps). GIXO stores what the source published and does not yet flag these, so "peak" values can be inflated by them. Spike flagging (kept, but excluded from peaks) is the next planned improvement.

## Licences and attribution

Data from PeeringDB, Euro-IX IXPDB, exchange operators (IX-F exports, IXP Manager, DE-CIX) and Packet Clearing House. PCH data is used under CC BY-NC-SA 3.0 Unported for non-commercial research.
