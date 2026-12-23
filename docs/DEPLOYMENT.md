# Deployment

GIXO has three parts: a PostgreSQL database, the ingestion worker, and the Next.js web app. All three read the same `DATABASE_URL`.

## Current status (2026-12-03)

| Part | Status |
|---|---|
| Code, tests, CI | On GitHub (`main`). 40 tests pass. The **Live verification** workflow runs on every push to `main` and `gixo-build`. |
| Live ingestion | **Verified in CI** against the real providers: 60 LIVE exchanges, 68 with measured history, 9/9 invariants (run of 2026-12-03 04:47 UTC; evidence on the `ci-evidence` branch). |
| Production database | **Provisioned and migrated** on Neon (project `fragrant-sea-14892230`, branch `production`, Postgres 18), linked with `neon init` / `neon deploy` (`neon.ts`). Schema at migration 0004. No provider data yet: the first ingestion runs from GitHub Actions. |
| Scheduled ingestion | **Running** from `main` with the `DATABASE_URL` secret; first `directory`, `history` and `traffic` runs succeeded on 2026-12-03. |
| Vercel deployment | **Not deployed yet.** Needs the repository imported into a Vercel project with `DATABASE_URL`. |

Nothing below has been done on your behalf; each step needs your accounts.

## 1. Database

### Neon (current setup)

The repository is linked to Neon with the Neon CLI. `neon.ts` declares the services (Postgres only); `.neon` (git-ignored) pins the org, project and branch.

```bash
npm i -g neon
neon login                 # or: echo "$NEON_API_KEY" | neon profile create DEFAULT --api-key -
neon deploy                # applies neon.ts and writes DATABASE_URL + DATABASE_URL_UNPOOLED to .env.local
npm run db:migrate         # uses DATABASE_URL_UNPOOLED (direct)
```

GIXO's scripts load `.env.local` automatically. Which string each part uses:

| Part | Variable | Why |
|---|---|---|
| Web app (Vercel) | `DATABASE_URL` (pooled) | Many short requests; node-postgres pool attached with `attachDatabasePool` on Vercel |
| Worker, migrations, `verify:data` | `DATABASE_URL_UNPOOLED` (direct), falling back to `DATABASE_URL` | Long batches and session state |

The database default time zone is UTC (migration 0004), so pooled sessions are UTC too.

If outbound port 5432 is blocked where you run the scripts, set `GIXO_DB_DRIVER=neon-websocket` to use Neon's serverless driver over port 443.

### Other providers

Either provider works; GIXO uses plain PostgreSQL (no extensions).

- **Neon:** create a project, copy the connection string. Use the **direct** (non-pooled) string for the worker and migrations, because the worker sets the session time zone. The pooled string is fine for Vercel.
- **Supabase:** Project Settings → Database → connection string. Use the session-mode string (port 5432) for the worker.

Then apply the schema once:

```bash
DATABASE_URL='postgres://…' npm run db:migrate
```

Free tiers are enough to start. Storage grows mainly with 5-minute samples; those older than 35 days are pruned once a coarser real series covers the same period (`GIXO_FINE_RETENTION_DAYS`).

## 2. Ingestion worker

### Option A: GitHub Actions (default, no extra hosting)

1. GitHub → repository → Settings → Secrets and variables → Actions → New repository secret:
   - `DATABASE_URL` (required). For Neon, use the **direct** string, i.e. the `DATABASE_URL_UNPOOLED` value from `.env.local`.
   - `PEERINGDB_API_KEY` (optional, recommended)
   - `ISOC_PULSE_API_TOKEN` (optional)
2. Actions → **Scheduled ingestion** → Run workflow → job `directory`, then `history`, then `traffic`. This seeds the database (directory takes a few minutes; PeeringDB is rate-limited).
3. From then on it runs by itself: traffic on a 15-minute schedule (GitHub delays and drops many of these; expect about 4 runs a day), directory + history daily at 02:23 UTC.

Scheduled workflows only run from the **default branch**, so merge `gixo-build` into `main` first. GitHub runs schedules on a best-effort basis (a few minutes late is normal) and pauses them after 60 days without repository activity.

### Option B: persistent worker

On any always-on host with Node 20+:

```bash
npm ci
DATABASE_URL='postgres://…' npm run worker
```

Traffic every `GIXO_TRAFFIC_INTERVAL_SECONDS` (default 900), directory + history daily. Use this when you want LIVE status to stay steady between runs.

### Weekly report

The **Weekly report** workflow runs on Mondays at 05:47 UTC and stores the report shown at `/reports`. It uses the same `DATABASE_URL` secret and needs nothing else. To generate a week by hand, run the workflow with the Monday it starts on, or:

```bash
npm run report:weekly -- --week 2026-12-14
```

A stored week is not changed by a second run; add `--force` to compute it again.

Optional AI wording (off by default):

1. Add the repository secret `ANTHROPIC_API_KEY`. The generator then sends the computed facts to `claude-sonnet-5-6`, one request per generated report, and stores the reworded version as a draft.
2. `GIXO_AI_MONTHLY_REQUEST_CAP` (repository variable, default 10) limits the requests per calendar month. When it is used up, the report keeps the template sentences.
3. Set `GIXO_ADMIN_TOKEN` on the web app. A draft is only shown to visitors after someone opens the report page, enters that token under **Review the AI wording**, reads the draft and approves it. Approved wording can be rejected again later.

## 3. Web app on Vercel

1. vercel.com → Add New → Project → import `thasan05/Project-Global-Internet-Exchange-Observatory-GIXO-`.
2. Framework preset: Next.js (detected). Build command `next build`.
3. Environment variables:
   - `DATABASE_URL` (required): the **pooled** Neon string (`-pooler` host). Neon's Vercel integration can set this for you.
   - `GIXO_ADMIN_TOKEN` (optional): enables the Test Source / Refresh Source buttons and the review of AI-worded reports, which require this token. Leave unset to disable them on a public site.
4. Deploy. Pages render from the database; with no database configured they show a setup notice instead of data.

## 4. Check it works

```bash
DATABASE_URL='postgres://…' npm run verify:data
```

This prints the invariants report (the same one CI publishes). Then open `/health` on the deployed site: the last job, failing sources and recent errors are listed there.

## Local development

```bash
npm ci
# any PostgreSQL 14+; e.g. docker run -e POSTGRES_PASSWORD=gixo -p 5432:5432 postgres:16
export DATABASE_URL=postgres://postgres:gixo@localhost:5432/postgres
npm run db:migrate
npm run ingest -- --job directory
npm run ingest -- --job traffic
npm run dev
```

To work offline with real data, restore the database dump published by CI:

```bash
git fetch origin ci-evidence
git show origin/ci-evidence:gixo.dump > gixo.dump
pg_restore --no-owner -d "$DATABASE_URL" gixo.dump && npm run db:migrate
```

The dump is a snapshot; as it ages, exchanges correctly show as RECENT rather than LIVE.
