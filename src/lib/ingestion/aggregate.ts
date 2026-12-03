import type { Db } from "../db";
import { classifyExchange } from "./freshness";
import { chunk } from "./store";

/** Recompute every exchange's availability status from stored evidence. */
export async function refreshExchangeStatus(db: Db, now: Date): Promise<Record<string, number>> {
  const latest = await db.query<{ exchange_id: number; provider: string; latest: string | Date }>(
    `select t.exchange_id, s.provider, max(t.ts) as latest
     from traffic_measurements t join data_sources s on s.id = t.source_id
     where not ('exceeds_provisioned_capacity' = any(t.quality_flags))
     group by t.exchange_id, s.provider`,
  );
  const feeds = await db.query<{ exchange_id: number; n: number; failing: number }>(
    `select exchange_id, count(*)::int as n,
            count(*) filter (where last_success_at is null and health in ('failing','restricted'))::int as failing
     from data_sources where kind = 'traffic' and exchange_id is not null and enabled group by exchange_id`,
  );
  const exchanges = await db.query<{ id: number; status: string }>("select id, status from exchanges");
  const traffic = new Map<number, { provider: string; latest: Date }[]>();
  for (const r of latest.rows) {
    const arr = traffic.get(Number(r.exchange_id)) ?? [];
    arr.push({ provider: r.provider, latest: new Date(r.latest) });
    traffic.set(Number(r.exchange_id), arr);
  }
  const feedMap = new Map(feeds.rows.map((f) => [Number(f.exchange_id), f]));
  const updates: { id: number; status: string; reason: string; latest: string | null }[] = [];
  const counts: Record<string, number> = {};
  for (const e of exchanges.rows) {
    const id = Number(e.id);
    const f = feedMap.get(id);
    const t = traffic.get(id) ?? [];
    const c = classifyExchange({ traffic: t, hasMetadata: true, trafficSourceCount: f?.n ?? 0, trafficSourcesAllFailing: Boolean(f && f.n > 0 && f.failing === f.n) }, now);
    counts[c.status] = (counts[c.status] ?? 0) + 1;
    const newest = t.length ? new Date(Math.max(...t.map((x) => x.latest.getTime()))).toISOString() : null;
    updates.push({ id, status: c.status, reason: c.reason, latest: newest });
  }
  for (const part of chunk(updates, 1000)) {
    await db.query(
      `update exchanges e set status = u.status, status_reason = u.reason, latest_traffic_at = u.latest::timestamptz,
         status_updated_at = case when e.status is distinct from u.status then now() else coalesce(e.status_updated_at, now()) end
       from jsonb_to_recordset($1::jsonb) as u(id bigint, status text, reason text, latest text) where e.id = u.id`,
      [JSON.stringify(part)],
    );
  }
  const day = now.toISOString().slice(0, 10);
  await db.query("delete from availability_snapshots where day = $1::date", [day]);
  await db.query(
    `insert into availability_snapshots (day, region, status, count)
     select $1::date, coalesce(region, 'Unknown'), status, count(*)::int from exchanges group by 2, 3`,
    [day],
  );
  return counts;
}

/**
 * Derived daily/monthly aggregates. For each exchange/source/day only the finest available
 * resolution is used, so overlapping 5-min / 30-min / 2-h / 1-day series are never double counted.
 * Periodic snapshots (PCH) are excluded: they are not time-series.
 */
export async function computeAggregates(db: Db, sinceDay: string): Promise<{ daily: number; monthly: number }> {
  await db.query(
    `with m as (
       select exchange_id, source_id, (ts at time zone 'UTC')::date as day, interval_seconds, measurement_type,
              inbound_bps, outbound_bps, total_bps, peak_inbound_bps, peak_outbound_bps, peak_total_bps
       from traffic_measurements
       where ts >= $1::date and interval_seconds > 0 and measurement_type <> 'periodic_snapshot'),
     f as (select exchange_id, source_id, day, min(interval_seconds) as iv from m group by 1,2,3)
     insert into daily_aggregates (exchange_id, source_id, day, measurement_type, avg_inbound_bps, avg_outbound_bps, avg_total_bps,
        peak_inbound_bps, peak_outbound_bps, peak_total_bps, sample_count, finest_interval_seconds, coverage_ratio, computed_at)
     select m.exchange_id, m.source_id, m.day, min(m.measurement_type),
            round(avg(m.inbound_bps))::bigint, round(avg(m.outbound_bps))::bigint, round(avg(m.total_bps))::bigint,
            max(coalesce(m.peak_inbound_bps, m.inbound_bps)), max(coalesce(m.peak_outbound_bps, m.outbound_bps)), max(coalesce(m.peak_total_bps, m.total_bps)),
            count(*)::int, f.iv, least(1.0, count(*) * f.iv / 86400.0), now()
     from m join f on f.exchange_id = m.exchange_id and f.source_id = m.source_id and f.day = m.day and f.iv = m.interval_seconds
     group by m.exchange_id, m.source_id, m.day, f.iv
     on conflict (exchange_id, source_id, day) do update set measurement_type = excluded.measurement_type,
        avg_inbound_bps = excluded.avg_inbound_bps, avg_outbound_bps = excluded.avg_outbound_bps, avg_total_bps = excluded.avg_total_bps,
        peak_inbound_bps = excluded.peak_inbound_bps, peak_outbound_bps = excluded.peak_outbound_bps, peak_total_bps = excluded.peak_total_bps,
        sample_count = excluded.sample_count, finest_interval_seconds = excluded.finest_interval_seconds,
        coverage_ratio = excluded.coverage_ratio, computed_at = now()`,
    [sinceDay],
  );
  await db.query(
    `insert into monthly_aggregates (exchange_id, source_id, month, measurement_type, avg_inbound_bps, avg_outbound_bps, avg_total_bps,
        peak_inbound_bps, peak_outbound_bps, peak_total_bps, days_with_data, computed_at)
     select exchange_id, source_id, date_trunc('month', day)::date, min(measurement_type),
            round(avg(avg_inbound_bps))::bigint, round(avg(avg_outbound_bps))::bigint, round(avg(avg_total_bps))::bigint,
            max(peak_inbound_bps), max(peak_outbound_bps), max(peak_total_bps), count(*)::int, now()
     from daily_aggregates where day >= date_trunc('month', $1::date)
     group by exchange_id, source_id, date_trunc('month', day)
     on conflict (exchange_id, source_id, month) do update set measurement_type = excluded.measurement_type,
        avg_inbound_bps = excluded.avg_inbound_bps, avg_outbound_bps = excluded.avg_outbound_bps, avg_total_bps = excluded.avg_total_bps,
        peak_inbound_bps = excluded.peak_inbound_bps, peak_outbound_bps = excluded.peak_outbound_bps, peak_total_bps = excluded.peak_total_bps,
        days_with_data = excluded.days_with_data, computed_at = now()`,
    [sinceDay],
  );
  const d = await db.query<{ n: number }>("select count(*)::int as n from daily_aggregates where day >= $1::date", [sinceDay]);
  const mo = await db.query<{ n: number }>("select count(*)::int as n from monthly_aggregates where month >= date_trunc('month', $1::date)", [sinceDay]);
  return { daily: d.rows[0].n, monthly: mo.rows[0].n };
}

/**
 * Storage retention: 5-minute samples older than `days` are removed once the source's own
 * coarser consolidations (30 min / 2 h / 1 day) for the same period are stored, and after daily
 * aggregates have been computed. Set GIXO_FINE_RETENTION_DAYS=0 to keep everything.
 */
export async function pruneFineSamples(db: Db, days: number): Promise<number> {
  if (!days || days <= 0) return 0;
  const r = await db.query<{ n: number }>(
    `with del as (
       delete from traffic_measurements t
       where t.interval_seconds = 300 and t.ts < now() - make_interval(days => $1)
         and exists (select 1 from traffic_measurements c where c.exchange_id = t.exchange_id and c.source_id = t.source_id
                     and c.interval_seconds > 300 and c.ts between t.ts - interval '1 day' and t.ts + interval '1 day')
       returning 1)
     select count(*)::int as n from del`,
    [days],
  );
  return r.rows[0].n;
}
