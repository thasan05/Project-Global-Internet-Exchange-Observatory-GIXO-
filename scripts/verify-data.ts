/**
 * Post-ingestion verification: checks the invariants GIXO promises (no synthetic values,
 * unit sanity, LIVE only with fresh real samples, aggregate-only feeds never split, ...)
 * and writes a human-readable report. Exit code 1 if any invariant fails.
 */
import fs from "node:fs";
import { closeDb, getDb } from "../src/lib/db";
import { formatBps } from "../src/lib/ingestion/units";

// Migrations and ingestion use the direct (non-pooled) connection: they rely on session state.
process.env.GIXO_DB_CONNECTION ??= "direct";

const db = getDb();
const q = async <T = Record<string, unknown>>(sql: string, p: unknown[] = []) => (await db.query<T>(sql, p)).rows;

const checks: { name: string; ok: boolean; detail: string }[] = [];
const check = (name: string, ok: boolean, detail: string) => checks.push({ name, ok, detail });

const counts = (await q<Record<string, number>>(`select
  (select count(*) from exchanges)::int as exchanges,
  (select count(*) from exchange_source_refs)::int as refs,
  (select count(*) from exchanges where latitude is not null)::int as with_coords,
  (select count(*) from data_sources)::int as sources,
  (select count(*) from data_sources where verification='verified')::int as verified_sources,
  (select count(*) from traffic_measurements)::int as measurements,
  (select count(distinct exchange_id) from traffic_measurements where measurement_type <> 'periodic_snapshot')::int as exchanges_with_timeseries,
  (select count(*) from exchange_members)::int as memberships,
  (select count(distinct asn) from exchange_members)::int as distinct_asns,
  (select count(*) from daily_aggregates)::int as daily_aggregates,
  (select count(*) from monthly_aggregates)::int as monthly_aggregates,
  (select min(ts) from traffic_measurements where measurement_type <> 'periodic_snapshot')::text as earliest_ts,
  (select max(ts) from traffic_measurements)::text as latest_ts`))[0];

const byProvider = await q(`select s.provider, s.kind, count(*)::int as sources,
   count(*) filter (where s.verification='verified')::int as verified,
   count(*) filter (where s.health='healthy')::int as healthy,
   count(*) filter (where s.health='stale')::int as stale,
   count(*) filter (where s.health in ('failing'))::int as failing,
   count(*) filter (where s.health='restricted')::int as restricted
   from data_sources s group by 1,2 order by 1,2`);
const statusCounts = await q(`select status, count(*)::int as n from exchanges group by 1 order by 2 desc`);

check("exchanges discovered", counts.exchanges > 500, `${counts.exchanges} canonical exchanges`);
check("at least one genuine traffic time-series ingested", counts.exchanges_with_timeseries > 0, `${counts.exchanges_with_timeseries} exchanges with measured time-series`);
const neg = (await q<{ n: number }>(`select count(*)::int as n from traffic_measurements where least(inbound_bps, outbound_bps, total_bps, peak_inbound_bps, peak_outbound_bps, peak_total_bps) < 0`))[0].n;
check("no negative rates", neg === 0, `${neg} rows`);
const split = (await q<{ n: number }>(`select count(*)::int as n from traffic_measurements where measurement_type='measured_aggregate' and (inbound_bps is not null or outbound_bps is not null)`))[0].n;
check("aggregate-only feeds never split into in/out", split === 0, `${split} rows`);
const summed = (await q<{ n: number }>(`select count(*)::int as n from traffic_measurements where measurement_type='measured_directional' and total_bps is not null`))[0].n;
check("directional feeds never get a synthetic total", summed === 0, `${summed} rows`);
const pchLive = (await q<{ n: number }>(`select count(*)::int as n from exchanges e where status='LIVE' and not exists (
   select 1 from traffic_measurements t join data_sources s on s.id=t.source_id where t.exchange_id=e.id and s.provider in ('ixp_manager','decix') and t.ts > now() - interval '30 minutes')`))[0].n;
check("LIVE only with a real sample < 30 min old", pchLive === 0, `${pchLive} violations`);
const future = (await q<{ n: number }>(`select count(*)::int as n from traffic_measurements where ts > now() + interval '10 minutes'`))[0].n;
check("no future timestamps", future === 0, `${future} rows`);
// Unit sanity: no single exchange may exceed 100 Tbps (DE-CIX FRA, the largest, peaks near 20 Tbps).
const huge = await q<{ name: string; v: number }>(`select e.name, max(greatest(t.inbound_bps, t.outbound_bps, t.total_bps)) as v from traffic_measurements t join exchanges e on e.id=t.exchange_id
   where t.measurement_type <> 'periodic_snapshot' group by e.name having max(greatest(t.inbound_bps, t.outbound_bps, t.total_bps)) > 1e14`);
check("unit sanity: no time-series exceeds 100 Tbps", huge.length === 0, huge.map((h) => `${h.name} ${formatBps(h.v)}`).join(", ") || "ok");
const dupRefs = (await q<{ n: number }>(`select count(*)::int as n from (select exchange_id from exchange_source_refs where provider='peeringdb' group by 1 having count(*) > 1) x`))[0].n;
check("no two PeeringDB IXs merged into one exchange", dupRefs === 0, `${dupRefs} exchanges`);

const live = await q<{ name: string; country: string; provider: string; ts: string; inbound_bps: number | null; outbound_bps: number | null; total_bps: number | null }>(`
  select distinct on (e.id) e.name, e.country, s.provider, t.ts::text, t.inbound_bps, t.outbound_bps, t.total_bps
  from exchanges e join traffic_measurements t on t.exchange_id=e.id join data_sources s on s.id=t.source_id
  where e.status='LIVE' and t.measurement_type <> 'periodic_snapshot'
  order by e.id, t.ts desc, t.interval_seconds asc`);
live.sort((a, b) => Math.max(b.inbound_bps ?? 0, b.total_bps ?? 0) - Math.max(a.inbound_bps ?? 0, a.total_bps ?? 0));
const sources = await q(`select id, provider, health, verification, last_http_status, last_error, latest_observation_at::text, health_reason from data_sources where kind='traffic' order by provider, id`);
const jobs = await q(`select id, job_type, status, started_at::text, finished_at::text, stats->'sources' as sources, stats->'rows' as rows, stats->'requests' as requests from ingestion_jobs order by id`);

const report = { generated_at: new Date().toISOString(), counts, byProvider, statusCounts, checks, live, sources, jobs };
fs.mkdirSync("verification", { recursive: true });
fs.writeFileSync("verification/report.json", JSON.stringify(report, null, 2));
const md = [
  `# GIXO live verification report`,
  ``,
  `Generated ${report.generated_at} by scripts/verify-data.ts against a database populated only by the real ingestion pipeline.`,
  ``,
  `## Invariants`,
  ...checks.map((c) => `- ${c.ok ? "PASS" : "FAIL"} — ${c.name}: ${c.detail}`),
  ``,
  `## Counts`,
  "```json",
  JSON.stringify(counts, null, 2),
  "```",
  `## Exchange availability`,
  ...statusCounts.map((s) => `- ${s.status}: ${s.n}`),
  ``,
  `## Sources by provider`,
  `| provider | kind | sources | verified | healthy | stale | failing | restricted |`,
  `|---|---|---|---|---|---|---|---|`,
  ...byProvider.map((p) => `| ${p.provider} | ${p.kind} | ${p.sources} | ${p.verified} | ${p.healthy} | ${p.stale} | ${p.failing} | ${p.restricted} |`),
  ``,
  `## LIVE exchanges (latest sample)`,
  `| exchange | country | provider | sample (UTC) | inbound | outbound | aggregate |`,
  `|---|---|---|---|---|---|---|`,
  ...live.map((l) => `| ${l.name} | ${l.country} | ${l.provider} | ${l.ts} | ${formatBps(l.inbound_bps)} | ${formatBps(l.outbound_bps)} | ${formatBps(l.total_bps)} |`),
  ``,
  `## Traffic sources`,
  `| source | health | verification | HTTP | newest sample | note |`,
  `|---|---|---|---|---|---|`,
  ...sources.map((s) => `| ${s.id} | ${s.health} | ${s.verification} | ${s.last_http_status ?? ""} | ${s.latest_observation_at ?? ""} | ${String(s.last_error ?? s.health_reason ?? "").replace(/\|/g, "/")} |`),
].join("\n");
fs.writeFileSync("verification/REPORT.md", md);
console.log(md.split("## Traffic sources")[0]);
await closeDb();
if (checks.some((c) => !c.ok)) process.exit(1);
