/**
 * Read-side queries. Every number shown in the UI comes from here, computed from stored
 * observations. Nothing is estimated, interpolated or defaulted to zero.
 */
import type { Db } from "./db";

export type Range = "1h" | "24h" | "7d" | "30d" | "90d" | "1y";
export const RANGES: { id: Range; label: string; seconds: number; bucket: number }[] = [
  { id: "1h", label: "1 hour", seconds: 3600, bucket: 300 },
  { id: "24h", label: "24 hours", seconds: 86400, bucket: 300 },
  { id: "7d", label: "7 days", seconds: 7 * 86400, bucket: 1800 },
  { id: "30d", label: "30 days", seconds: 30 * 86400, bucket: 7200 },
  { id: "90d", label: "90 days", seconds: 90 * 86400, bucket: 86400 },
  { id: "1y", label: "1 year", seconds: 365 * 86400, bucket: 86400 },
];
export function rangeOf(id: string | undefined): (typeof RANGES)[number] {
  return RANGES.find((r) => r.id === id) ?? RANGES[1];
}

/** LIVE window used for "current" figures; matches THRESHOLDS.*.liveSeconds. */
export const CURRENT_WINDOW = "30 minutes";

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

/** Latest real sample per exchange inside the LIVE window — one source per exchange, so feeds are never double counted. */
const CURRENT_CTE = `
  current_samples as (
    select distinct on (t.exchange_id) t.exchange_id, t.source_id, s.provider, t.ts, t.interval_seconds,
           t.inbound_bps, t.outbound_bps, t.total_bps, t.measurement_type,
           coalesce(t.total_bps, greatest(t.inbound_bps, t.outbound_bps)) as throughput_bps
    from traffic_measurements t join data_sources s on s.id = t.source_id
    where t.measurement_type <> 'periodic_snapshot' and t.ts > now() - interval '${CURRENT_WINDOW}'
    order by t.exchange_id, t.ts desc, t.interval_seconds asc
  )`;

const LATEST_CAPACITY_CTE = `
  capacity as (
    select distinct on (exchange_id) exchange_id, value_numeric as capacity_bps, metric, observed_on
    from exchange_metadata where metric in ('ixf_provisioned_capacity_bps','peeringdb_provisioned_capacity_bps')
    order by exchange_id, observed_on desc, (metric = 'ixf_provisioned_capacity_bps') desc
  )`;

export interface Overview {
  totalExchanges: number;
  statusCounts: Record<string, number>;
  monitoredEver: number;
  current: {
    directionalExchanges: number;
    inboundBps: number | null;
    outboundBps: number | null;
    aggregateOnlyExchanges: number;
    aggregateOnlyBps: number | null;
    throughputBps: number | null;
    oldestSample: string | null;
    newestSample: string | null;
  };
  members: { asns: number; networks: number; memberships: number; lastSeen: string | null };
  sources: { total: number; verified: number; healthy: number; trafficTotal: number; trafficHealthy: number; lastSuccess: string | null };
  lastJob: { job_type: string; status: string; finished_at: string | null } | null;
  /** When the worker last read the traffic feeds. Nothing can be LIVE for long after that. */
  lastTrafficJobAt: string | null;
}

export async function getOverview(db: Db): Promise<Overview> {
  const [counts, cur, mem, src, job, trafficJob] = await Promise.all([
    db.query<{ status: string; n: number }>("select status, count(*)::int as n from exchanges_now group by status"),
    db.query<Record<string, unknown>>(
      `with ${CURRENT_CTE}
       select
         count(*) filter (where measurement_type = 'measured_directional')::int as directional,
         sum(inbound_bps) filter (where measurement_type = 'measured_directional') as inbound,
         sum(outbound_bps) filter (where measurement_type = 'measured_directional') as outbound,
         count(*) filter (where measurement_type = 'measured_aggregate')::int as aggregate_only,
         sum(total_bps) filter (where measurement_type = 'measured_aggregate') as aggregate_bps,
         sum(throughput_bps) as throughput, min(ts) as oldest, max(ts) as newest,
         (select count(distinct exchange_id)::int from traffic_measurements where measurement_type <> 'periodic_snapshot') as monitored_ever
       from current_samples`,
    ),
    db.query<Record<string, unknown>>(
      `select count(distinct asn)::int as asns,
              (select count(distinct n.peeringdb_id)::int from networks n where exists (select 1 from exchange_members m where m.asn = n.asn)) as networks,
              -- PeeringDB and IX-F often list the same network at the same exchange: that is one membership
              count(distinct (exchange_id, asn))::int as memberships, max(last_seen_at) as last_seen
       from exchange_members`,
    ),
    db.query<Record<string, unknown>>(
      `select count(*)::int as total, count(*) filter (where verification='verified')::int as verified,
              count(*) filter (where health='healthy')::int as healthy,
              count(*) filter (where kind='traffic')::int as traffic_total,
              count(*) filter (where kind='traffic' and health='healthy')::int as traffic_healthy,
              max(last_success_at) as last_success
       from data_sources where enabled`,
    ),
    db.query<{ job_type: string; status: string; finished_at: string | null }>(
      "select job_type, status, finished_at from ingestion_jobs where finished_at is not null order by finished_at desc limit 1",
    ),
    db.query<{ at: string | null }>("select max(finished_at) as at from ingestion_jobs where job_type in ('traffic', 'all') and status in ('succeeded', 'partial')"),
  ]);
  const c = cur.rows[0] ?? {};
  const m = mem.rows[0] ?? {};
  const s = src.rows[0] ?? {};
  const statusCounts = Object.fromEntries(counts.rows.map((r) => [r.status, Number(r.n)]));
  const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  return {
    totalExchanges: counts.rows.reduce((a, r) => a + Number(r.n), 0),
    statusCounts,
    monitoredEver: Number(c.monitored_ever ?? 0),
    current: {
      directionalExchanges: Number(c.directional ?? 0),
      inboundBps: num(c.inbound),
      outboundBps: num(c.outbound),
      aggregateOnlyExchanges: Number(c.aggregate_only ?? 0),
      aggregateOnlyBps: num(c.aggregate_bps),
      throughputBps: num(c.throughput),
      oldestSample: iso(c.oldest),
      newestSample: iso(c.newest),
    },
    members: { asns: Number(m.asns ?? 0), networks: Number(m.networks ?? 0), memberships: Number(m.memberships ?? 0), lastSeen: iso(m.last_seen) },
    sources: {
      total: Number(s.total ?? 0),
      verified: Number(s.verified ?? 0),
      healthy: Number(s.healthy ?? 0),
      trafficTotal: Number(s.traffic_total ?? 0),
      trafficHealthy: Number(s.traffic_healthy ?? 0),
      lastSuccess: iso(s.last_success),
    },
    lastJob: job.rows[0] ? { ...job.rows[0], finished_at: iso(job.rows[0].finished_at) } : null,
    lastTrafficJobAt: iso(trafficJob.rows[0]?.at),
  };
}

export interface MapPoint {
  id: number;
  slug: string;
  name: string;
  country: string | null;
  city: string | null;
  region: string | null;
  lat: number;
  lon: number;
  status: string;
  throughputBps: number | null;
  providers: string[];
}

export async function getMapPoints(db: Db): Promise<{ points: MapPoint[]; withoutCoordinates: number }> {
  const r = await db.query<Record<string, unknown>>(
    `with ${CURRENT_CTE},
     prov as (select exchange_id, array_agg(distinct provider order by provider) as providers from exchange_source_refs group by exchange_id)
     select e.id, e.slug, e.name, e.country, e.city, e.region, e.latitude, e.longitude, e.status, c.throughput_bps, p.providers
     from exchanges_now e left join current_samples c on c.exchange_id = e.id left join prov p on p.exchange_id = e.id
     where e.latitude is not null and e.longitude is not null`,
  );
  const missing = await db.query<{ n: number }>("select count(*)::int as n from exchanges_now where latitude is null or longitude is null");
  return {
    points: r.rows.map((x) => ({
      id: Number(x.id),
      slug: x.slug as string,
      name: x.name as string,
      country: (x.country as string) ?? null,
      city: (x.city as string) ?? null,
      region: (x.region as string) ?? null,
      lat: Number(x.latitude),
      lon: Number(x.longitude),
      status: x.status as string,
      throughputBps: x.throughput_bps === null ? null : Number(x.throughput_bps),
      providers: (x.providers as string[]) ?? [],
    })),
    withoutCoordinates: missing.rows[0].n,
  };
}

export interface RankingRow {
  id: number;
  slug: string;
  name: string;
  country: string | null;
  region: string | null;
  provider: string;
  sourceId: string;
  measurementType: string;
  ts: string;
  inboundBps: number | null;
  outboundBps: number | null;
  throughputBps: number;
  peak24hBps: number | null;
  capacityBps: number | null;
  capacityMetric: string | null;
  utilization: number | null;
}

/** Ranking of LIVE exchanges by current measured throughput. Only exchanges with a fresh real sample are ranked. */
export async function getRanking(db: Db, limit = 100): Promise<RankingRow[]> {
  const r = await db.query<Record<string, unknown>>(
    `with ${CURRENT_CTE}, ${LATEST_CAPACITY_CTE},
     peak as (
       select t.exchange_id, t.source_id,
              max(coalesce(t.peak_total_bps, t.total_bps, greatest(t.peak_inbound_bps, t.peak_outbound_bps, t.inbound_bps, t.outbound_bps))) as peak
       from traffic_measurements t join current_samples c on c.exchange_id = t.exchange_id and c.source_id = t.source_id
       where t.ts > now() - interval '24 hours' and t.interval_seconds between 1 and 1800
       group by 1, 2)
     select e.id, e.slug, e.name, e.country, e.region, c.provider, c.source_id, c.measurement_type, c.ts,
            c.inbound_bps, c.outbound_bps, c.throughput_bps, p.peak, cap.capacity_bps, cap.metric as capacity_metric
     from current_samples c join exchanges_now e on e.id = c.exchange_id
     left join peak p on p.exchange_id = c.exchange_id and p.source_id = c.source_id
     left join capacity cap on cap.exchange_id = c.exchange_id
     order by c.throughput_bps desc nulls last limit $1`,
    [limit],
  );
  return r.rows.map((x) => {
    const cap = x.capacity_bps === null ? null : Number(x.capacity_bps);
    const peak = x.peak === null ? null : Number(x.peak);
    return {
      id: Number(x.id),
      slug: x.slug as string,
      name: x.name as string,
      country: (x.country as string) ?? null,
      region: (x.region as string) ?? null,
      provider: x.provider as string,
      sourceId: x.source_id as string,
      measurementType: x.measurement_type as string,
      ts: iso(x.ts)!,
      inboundBps: x.inbound_bps === null ? null : Number(x.inbound_bps),
      outboundBps: x.outbound_bps === null ? null : Number(x.outbound_bps),
      throughputBps: Number(x.throughput_bps),
      peak24hBps: peak,
      capacityBps: cap,
      capacityMetric: (x.capacity_metric as string) ?? null,
      // Only meaningful when both exist and the ratio is physically possible.
      utilization: cap && peak && cap > 0 && peak <= cap ? peak / cap : null,
    };
  });
}

export interface ExchangeListRow {
  id: number;
  slug: string;
  name: string;
  country: string | null;
  city: string | null;
  region: string | null;
  status: string;
  latestTrafficAt: string | null;
  memberAsns: number;
  capacityBps: number | null;
  providers: string[];
}

export async function listExchanges(
  db: Db,
  f: { q?: string; region?: string; country?: string; status?: string; provider?: string; sort?: string; limit?: number; offset?: number },
): Promise<{ rows: ExchangeListRow[]; total: number }> {
  const where: string[] = [];
  const p: unknown[] = [];
  if (f.q) {
    p.push(`%${f.q}%`);
    where.push(`(e.name ilike $${p.length} or e.name_long ilike $${p.length} or e.city ilike $${p.length} or exists (select 1 from exchange_aliases a where a.exchange_id = e.id and a.alias ilike $${p.length}))`);
  }
  if (f.region) {
    p.push(f.region);
    where.push(`e.region = $${p.length}`);
  }
  if (f.country) {
    p.push(f.country.toUpperCase());
    where.push(`e.country = $${p.length}`);
  }
  if (f.status) {
    p.push(f.status);
    where.push(`e.status = $${p.length}`);
  }
  if (f.provider) {
    p.push(f.provider);
    where.push(`exists (select 1 from exchange_source_refs r where r.exchange_id = e.id and r.provider = $${p.length})`);
  }
  const w = where.length ? `where ${where.join(" and ")}` : "";
  const order =
    f.sort === "members"
      ? "member_asns desc, e.name"
      : f.sort === "capacity"
        ? "cap.capacity_bps desc nulls last, e.name"
        : f.sort === "updated"
          ? "e.latest_traffic_at desc nulls last, e.name"
          : f.sort === "status"
            ? "array_position(array['LIVE','RECENT','HISTORICAL','METADATA_ONLY','UNAVAILABLE','UNKNOWN'], e.status), e.name"
            : "e.name";
  const total = await db.query<{ n: number }>(`select count(*)::int as n from exchanges_now e ${w}`, p);
  const limit = Math.min(f.limit ?? 100, 500);
  const r = await db.query<Record<string, unknown>>(
    `with ${LATEST_CAPACITY_CTE},
     mem as (select exchange_id, count(distinct asn)::int as member_asns from exchange_members group by 1),
     prov as (select exchange_id, array_agg(distinct provider order by provider) as providers from exchange_source_refs group by 1)
     select e.id, e.slug, e.name, e.country, e.city, e.region, e.status, e.latest_traffic_at,
            coalesce(mem.member_asns, 0) as member_asns, cap.capacity_bps, prov.providers
     from exchanges_now e left join mem on mem.exchange_id = e.id left join capacity cap on cap.exchange_id = e.id
     left join prov on prov.exchange_id = e.id
     ${w} order by ${order} limit ${limit} offset ${Math.max(0, f.offset ?? 0)}`,
    p,
  );
  return {
    total: total.rows[0].n,
    rows: r.rows.map((x) => ({
      id: Number(x.id),
      slug: x.slug as string,
      name: x.name as string,
      country: (x.country as string) ?? null,
      city: (x.city as string) ?? null,
      region: (x.region as string) ?? null,
      status: x.status as string,
      latestTrafficAt: iso(x.latest_traffic_at),
      memberAsns: Number(x.member_asns),
      capacityBps: x.capacity_bps === null ? null : Number(x.capacity_bps),
      providers: (x.providers as string[]) ?? [],
    })),
  };
}

export async function getExchange(db: Db, slug: string) {
  const e = (await db.query<Record<string, unknown>>("select * from exchanges_now where slug = $1", [slug])).rows[0];
  if (!e) return null;
  const id = Number(e.id);
  const [refs, locs, meta, sources, members, current, history] = await Promise.all([
    db.query<Record<string, unknown>>("select provider, external_id, match_method, first_seen_at, last_seen_at from exchange_source_refs where exchange_id=$1 order by provider", [id]),
    db.query<Record<string, unknown>>("select facility_pdb_id, name, city, country, latitude, longitude from exchange_locations where exchange_id=$1 order by name", [id]),
    db.query<Record<string, unknown>>(
      `select distinct on (metric) metric, value_numeric, value_text, observed_on, source_id from exchange_metadata where exchange_id=$1 order by metric, observed_on desc`,
      [id],
    ),
    db.query<Record<string, unknown>>(
      `select s.id, s.provider, s.name, s.kind, s.endpoint, s.health, s.health_reason, s.verification, s.last_success_at, s.last_error, s.latest_observation_at,
              (select count(*)::int from traffic_measurements t where t.source_id = s.id) as samples,
              (select min(ts) from traffic_measurements t where t.source_id = s.id) as earliest
       from data_sources s where s.exchange_id = $1 or (s.provider = 'pch' and exists (select 1 from traffic_measurements t where t.source_id = s.id and t.exchange_id = $1))
          or (s.provider = 'ixf' and s.config->'linkedExchangeIds' @> to_jsonb($1::bigint))
       order by s.kind, s.id`,
      [id],
    ),
    db.query<Record<string, unknown>>(
      `select m.asn, coalesce(max(m.member_name), max(a.name)) as name, array_agg(distinct m.provider) as providers,
              max(m.port_speed_bps) filter (where m.provider = 'ixf') as ixf_speed, max(m.port_speed_bps) filter (where m.provider = 'peeringdb') as pdb_speed
       from exchange_members m left join autonomous_systems a on a.asn = m.asn
       where m.exchange_id = $1 group by m.asn order by coalesce(max(m.port_speed_bps), 0) desc, m.asn limit 500`,
      [id],
    ),
    db.query<Record<string, unknown>>(
      `with ${CURRENT_CTE} select * from current_samples where exchange_id = $1`,
      [id],
    ),
    db.query<Record<string, unknown>>(
      `select s.provider, t.source_id, t.measurement_type, min(t.ts) as first, max(t.ts) as last, count(*)::int as n,
              max(coalesce(t.peak_total_bps, t.total_bps, greatest(t.peak_inbound_bps, t.peak_outbound_bps))) as max_peak,
              array_agg(distinct t.interval_seconds order by t.interval_seconds) as intervals,
              bool_or('exceeds_provisioned_capacity' = any(t.quality_flags)) as flagged
       from traffic_measurements t join data_sources s on s.id = t.source_id where t.exchange_id = $1 group by 1, 2, 3 order by 1`,
      [id],
    ),
  ]);
  return {
    exchange: e,
    refs: refs.rows,
    locations: locs.rows,
    metadata: Object.fromEntries(meta.rows.map((m) => [m.metric as string, m])),
    sources: sources.rows,
    members: members.rows,
    current: current.rows[0] ?? null,
    history: history.rows,
  };
}

export interface SeriesPoint {
  t: string;
  inbound: number | null;
  outbound: number | null;
  total: number | null;
  peakIn: number | null;
  peakOut: number | null;
  peakTotal: number | null;
  interval: number | null;
}

/** One exchange/source time-series for a range; buckets with no observation are returned as nulls (gaps). */
export async function getSeries(db: Db, exchangeId: number, sourceId: string, range: Range): Promise<SeriesPoint[]> {
  const r = rangeOf(range);
  const rows = await db.query<Record<string, unknown>>(
    `with m as (
       select to_timestamp(floor(extract(epoch from ts) / $4) * $4) as bucket, interval_seconds,
              inbound_bps, outbound_bps, total_bps, peak_inbound_bps, peak_outbound_bps, peak_total_bps
       from traffic_measurements
       where exchange_id = $1 and source_id = $2 and ts >= now() - make_interval(secs => $3) and interval_seconds between 1 and $4),
     f as (select bucket, min(interval_seconds) as iv from m group by bucket),
     a as (
       select m.bucket, f.iv, avg(inbound_bps) as i, avg(outbound_bps) as o, avg(total_bps) as tot,
              max(coalesce(peak_inbound_bps, inbound_bps)) as pi, max(coalesce(peak_outbound_bps, outbound_bps)) as po,
              max(coalesce(peak_total_bps, total_bps)) as pt
       from m join f on f.bucket = m.bucket and f.iv = m.interval_seconds group by m.bucket, f.iv)
     select g.bucket, a.iv, a.i, a.o, a.tot, a.pi, a.po, a.pt
     from generate_series(to_timestamp(floor(extract(epoch from now() - make_interval(secs => $3)) / $4) * $4), now(), make_interval(secs => $4)) as g(bucket)
     left join a on a.bucket = g.bucket order by g.bucket`,
    [exchangeId, sourceId, r.seconds, r.bucket],
  );
  const n = (v: unknown) => (v === null || v === undefined ? null : Math.round(Number(v)));
  return rows.rows.map((x) => ({
    t: iso(x.bucket)!,
    inbound: n(x.i),
    outbound: n(x.o),
    total: n(x.tot),
    peakIn: n(x.pi),
    peakOut: n(x.po),
    peakTotal: n(x.pt),
    interval: x.iv === null ? null : Number(x.iv),
  }));
}

/**
 * Sum over the monitored sample per bucket, with the number of exchanges that actually reported in
 * that bucket. Buckets where nobody reported stay null. Throughput = total for aggregate feeds,
 * max(in, out) for directional feeds.
 */
export async function getSampleSeries(db: Db, range: Range, region?: string) {
  const r = rangeOf(range);
  const p: unknown[] = [r.seconds, r.bucket];
  let regionFilter = "";
  if (region) {
    p.push(region);
    regionFilter = `and e.region = $${p.length}`;
  }
  const rows = await db.query<Record<string, unknown>>(
    `with chosen as (
       -- one traffic source per exchange: the one with the most samples in range
       select distinct on (t.exchange_id) t.exchange_id, t.source_id
       from traffic_measurements t join exchanges_now e on e.id = t.exchange_id
       where t.measurement_type <> 'periodic_snapshot' and t.ts >= now() - make_interval(secs => $1) ${regionFilter}
       group by t.exchange_id, t.source_id order by t.exchange_id, count(*) desc, t.source_id),
     m as (
       select t.exchange_id, to_timestamp(floor(extract(epoch from t.ts) / $2) * $2) as bucket, t.interval_seconds,
              t.measurement_type, t.inbound_bps, t.outbound_bps, coalesce(t.total_bps, greatest(t.inbound_bps, t.outbound_bps)) as thr
       from traffic_measurements t join chosen c on c.exchange_id = t.exchange_id and c.source_id = t.source_id
       where t.ts >= now() - make_interval(secs => $1) and t.interval_seconds between 1 and $2),
     f as (select exchange_id, bucket, min(interval_seconds) as iv from m group by 1, 2),
     per as (
       select m.exchange_id, m.bucket, min(m.measurement_type) as mt, avg(m.inbound_bps) as i, avg(m.outbound_bps) as o, avg(m.thr) as thr
       from m join f on f.exchange_id = m.exchange_id and f.bucket = m.bucket and f.iv = m.interval_seconds group by 1, 2)
     select g.bucket,
            sum(per.i) filter (where per.mt = 'measured_directional') as inbound,
            sum(per.o) filter (where per.mt = 'measured_directional') as outbound,
            sum(per.thr) as throughput,
            count(per.exchange_id)::int as reporting
     from generate_series(to_timestamp(floor(extract(epoch from now() - make_interval(secs => $1)) / $2) * $2), now(), make_interval(secs => $2)) as g(bucket)
     left join per on per.bucket = g.bucket group by g.bucket order by g.bucket`,
    p,
  );
  const n = (v: unknown) => (v === null || v === undefined ? null : Math.round(Number(v)));
  return rows.rows.map((x) => ({ t: iso(x.bucket)!, inbound: n(x.inbound), outbound: n(x.outbound), throughput: n(x.throughput), reporting: Number(x.reporting) }));
}

export async function getRegions(db: Db) {
  const r = await db.query<Record<string, unknown>>(
    `with ${CURRENT_CTE},
     ever as (select distinct exchange_id from traffic_measurements where measurement_type <> 'periodic_snapshot'),
     mem as (select e.region, count(distinct m.asn)::int as asns from exchange_members m join exchanges_now e on e.id = m.exchange_id group by 1)
     select coalesce(e.region, 'Unknown') as region, count(*)::int as exchanges,
            count(*) filter (where e.status = 'LIVE')::int as live,
            count(*) filter (where e.status in ('RECENT','HISTORICAL'))::int as stale_or_historical,
            count(ever.exchange_id)::int as monitored_ever,
            count(c.exchange_id)::int as reporting_now,
            sum(c.inbound_bps) filter (where c.measurement_type='measured_directional') as inbound,
            sum(c.outbound_bps) filter (where c.measurement_type='measured_directional') as outbound,
            sum(c.throughput_bps) as throughput,
            max(mem.asns) as asns
     from exchanges_now e left join ever on ever.exchange_id = e.id left join current_samples c on c.exchange_id = e.id
     left join mem on mem.region is not distinct from e.region
     group by 1 order by throughput desc nulls last, exchanges desc`,
  );
  const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  return r.rows.map((x) => ({
    region: x.region as string,
    exchanges: Number(x.exchanges),
    live: Number(x.live),
    staleOrHistorical: Number(x.stale_or_historical),
    monitoredEver: Number(x.monitored_ever),
    reportingNow: Number(x.reporting_now),
    inboundBps: n(x.inbound),
    outboundBps: n(x.outbound),
    throughputBps: n(x.throughput),
    asns: n(x.asns),
  }));
}

export async function getSources(db: Db) {
  const r = await db.query<Record<string, unknown>>(
    `select s.id, s.provider, s.name, s.kind, s.endpoint, s.format, s.auth_required, s.license, s.verification, s.health, s.health_reason,
            s.circuit_state, s.consecutive_failures, s.last_attempt_at, s.last_success_at, s.last_error, s.last_http_status,
            s.avg_response_ms, s.latest_observation_at, s.discovered_via, s.refresh_interval_seconds, e.name as exchange_name, e.slug as exchange_slug,
            (select count(*)::int from traffic_measurements t where t.source_id = s.id) as samples
     from data_sources s left join exchanges_now e on e.id = s.exchange_id order by s.provider, s.kind, s.id`,
  );
  return r.rows;
}

export async function getSource(db: Db, id: string) {
  const s = (await db.query<Record<string, unknown>>(
    `select s.*, e.name as exchange_name, e.slug as exchange_slug from data_sources s left join exchanges_now e on e.id = s.exchange_id where s.id = $1`,
    [id],
  )).rows[0];
  if (!s) return null;
  const [raw, logs] = await Promise.all([
    db.query<Record<string, unknown>>("select fetched_at, url, http_status, content_type, bytes, sha256, body_excerpt from source_raw_responses where source_id = $1", [id]),
    db.query<Record<string, unknown>>("select at, level, message, http_status, duration_ms, details from ingestion_logs where source_id = $1 order by at desc limit 100", [id]),
  ]);
  return { source: s, raw: raw.rows[0] ?? null, logs: logs.rows };
}

export async function getJobs(db: Db, limit = 50) {
  return (
    await db.query<Record<string, unknown>>(
      "select id, job_type, trigger, status, started_at, finished_at, stats, error from ingestion_jobs order by started_at desc limit $1",
      [limit],
    )
  ).rows;
}

export async function getRecentErrors(db: Db, limit = 50) {
  return (
    await db.query<Record<string, unknown>>(
      "select l.at, l.level, l.message, l.http_status, l.source_id, l.job_id from ingestion_logs l where l.level in ('warn','error') order by l.at desc limit $1",
      [limit],
    )
  ).rows;
}

export async function getAsns(db: Db, q?: string, limit = 100) {
  const p: unknown[] = [];
  let w = "";
  if (q) {
    const asn = Number(q.replace(/^as/i, ""));
    if (Number.isSafeInteger(asn) && asn > 0) {
      p.push(asn);
      w = `where m.asn = $1`;
    } else {
      p.push(`%${q}%`);
      w = `where a.name ilike $1 or m.member_name ilike $1`;
    }
  }
  return (
    await db.query<Record<string, unknown>>(
      `select m.asn, coalesce(max(a.name), max(m.member_name)) as name, max(n.info_type) as info_type,
              count(distinct m.exchange_id)::int as exchanges, count(distinct e.country)::int as countries,
              sum(m.port_speed_bps) filter (where m.provider = 'peeringdb') as pdb_capacity
       from exchange_members m join exchanges_now e on e.id = m.exchange_id
       left join autonomous_systems a on a.asn = m.asn left join networks n on n.asn = m.asn
       ${w} group by m.asn order by exchanges desc, m.asn limit ${Math.min(limit, 500)}`,
      p,
    )
  ).rows;
}

export async function getAsnDetail(db: Db, asn: number) {
  const a = (await db.query<Record<string, unknown>>("select * from autonomous_systems where asn = $1", [asn])).rows[0] ?? null;
  const net = (await db.query<Record<string, unknown>>("select * from networks where asn = $1 limit 1", [asn])).rows[0] ?? null;
  const ex = (
    await db.query<Record<string, unknown>>(
      `select e.slug, e.name, e.country, e.city, e.status, array_agg(distinct m.provider) as providers, max(m.port_speed_bps) as speed
       from exchange_members m join exchanges_now e on e.id = m.exchange_id where m.asn = $1 group by e.id, e.slug, e.name, e.country, e.city, e.status order by e.name`,
      [asn],
    )
  ).rows;
  return { as: a, network: net, exchanges: ex };
}

// ---------------------------------------------------------------------------
// Research
// ---------------------------------------------------------------------------

/** Year-over-year change per exchange: mean of the last 30 daily averages vs the same 30 days a year earlier. */
export async function getYoY(db: Db) {
  return (
    await db.query<Record<string, unknown>>(
      `with d as (
         select a.exchange_id, a.source_id, a.day, coalesce(a.avg_total_bps, greatest(a.avg_inbound_bps, a.avg_outbound_bps)) as thr
         from daily_aggregates a),
       recent as (select exchange_id, source_id, avg(thr) as v, count(*) as n from d where day > current_date - 30 group by 1, 2),
       prior as (select exchange_id, source_id, avg(thr) as v, count(*) as n from d where day > current_date - 395 and day <= current_date - 365 group by 1, 2)
       select e.slug, e.name, e.country, s.provider, r.v as recent, p.v as prior, r.n as recent_days, p.n as prior_days, (r.v / nullif(p.v, 0) - 1) as change
       from recent r join prior p using (exchange_id, source_id) join exchanges_now e on e.id = r.exchange_id join data_sources s on s.id = r.source_id
       where r.n >= 20 and p.n >= 20 order by r.v desc`,
    )
  ).rows;
}

export async function getMonthlyTop(db: Db, limit = 8) {
  return (
    await db.query<Record<string, unknown>>(
      `with top as (
         select exchange_id, source_id from monthly_aggregates where month >= date_trunc('month', current_date) - interval '1 month'
         group by 1, 2 order by max(coalesce(avg_total_bps, greatest(avg_inbound_bps, avg_outbound_bps))) desc limit $1)
       select e.name, m.month, coalesce(m.avg_total_bps, greatest(m.avg_inbound_bps, m.avg_outbound_bps)) as thr, m.days_with_data
       from monthly_aggregates m join top using (exchange_id, source_id) join exchanges_now e on e.id = m.exchange_id
       order by m.month, e.name`,
      [limit],
    )
  ).rows;
}

export async function getMetadataTrend(db: Db, metric: string) {
  return (
    await db.query<Record<string, unknown>>(
      `select observed_on, sum(value_numeric) as total, count(distinct exchange_id)::int as exchanges
       from exchange_metadata where metric = $1 group by observed_on order by observed_on`,
      [metric],
    )
  ).rows;
}

export async function getAvailabilityHistory(db: Db) {
  return (
    await db.query<Record<string, unknown>>("select day, status, sum(count)::int as n from availability_snapshots group by 1, 2 order by 1, 2")
  ).rows;
}

export async function getDistribution(db: Db) {
  const rows = await getRanking(db, 1000);
  const total = rows.reduce((a, r) => a + r.throughputBps, 0);
  let cum = 0;
  return {
    total,
    rows: rows.map((r, i) => {
      cum += r.throughputBps;
      return { rank: i + 1, name: r.name, slug: r.slug, throughputBps: r.throughputBps, share: total ? r.throughputBps / total : null, cumulative: total ? cum / total : null };
    }),
  };
}

export async function getDailyAggregatesCsvRows(db: Db, days = 400) {
  return (
    await db.query<Record<string, unknown>>(
      `select e.name as exchange, e.country, s.provider, a.source_id, a.day, a.measurement_type, a.avg_inbound_bps, a.avg_outbound_bps, a.avg_total_bps,
              a.peak_inbound_bps, a.peak_outbound_bps, a.peak_total_bps, a.sample_count, a.finest_interval_seconds, a.coverage_ratio
       from daily_aggregates a join exchanges_now e on e.id = a.exchange_id join data_sources s on s.id = a.source_id
       where a.day > current_date - $1::int order by e.name, a.day`,
      [days],
    )
  ).rows;
}

/** Average daily throughput in the last N days vs the N days before, per exchange (finest-resolution daily aggregates). */
export async function getPeriodComparison(db: Db, days: number) {
  return (
    await db.query<Record<string, unknown>>(
      `with d as (
         select a.exchange_id, a.source_id, a.day, a.coverage_ratio,
                coalesce(a.avg_total_bps, greatest(a.avg_inbound_bps, a.avg_outbound_bps)) as thr,
                a.avg_inbound_bps, a.avg_outbound_bps, coalesce(a.peak_total_bps, greatest(a.peak_inbound_bps, a.peak_outbound_bps)) as peak
         from daily_aggregates a where a.day >= current_date - ($1::int * 2) and a.day < current_date),
       cur as (select exchange_id, source_id, avg(thr) as thr, avg(avg_inbound_bps) as i, avg(avg_outbound_bps) as o, max(peak) as peak, count(*) as n
               from d where day >= current_date - $1::int group by 1, 2),
       prev as (select exchange_id, source_id, avg(thr) as thr, count(*) as n from d where day < current_date - $1::int group by 1, 2)
       select e.slug, e.name, e.country, s.provider, cur.thr, cur.i, cur.o, cur.peak, cur.n as days, prev.thr as prev_thr, prev.n as prev_days,
              case when prev.n >= $1::int * 0.7 and cur.n >= $1::int * 0.7 then cur.thr / nullif(prev.thr, 0) - 1 end as change
       from cur join exchanges_now e on e.id = cur.exchange_id join data_sources s on s.id = cur.source_id
       left join prev on prev.exchange_id = cur.exchange_id and prev.source_id = cur.source_id
       order by cur.thr desc nulls last limit 60`,
      [days],
    )
  ).rows;
}
