import { createHash } from "node:crypto";
import type { Db } from "../db";
import type { HttpResponse } from "./http";
import type { Health, MeasurementRow, SourceDescriptor, SourceHealth, SourceRow, Verification } from "./types";

export function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

export async function upsertSource(db: Db, s: SourceDescriptor): Promise<void> {
  await db.query(
    `insert into data_sources (id, provider, name, kind, endpoint, format, auth_required, license,
        refresh_interval_seconds, live_threshold_seconds, recent_threshold_seconds, exchange_id, discovered_via, config)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb)
     on conflict (id) do update set
        name = excluded.name, endpoint = excluded.endpoint, format = excluded.format,
        auth_required = excluded.auth_required, license = excluded.license,
        refresh_interval_seconds = excluded.refresh_interval_seconds,
        live_threshold_seconds = excluded.live_threshold_seconds,
        recent_threshold_seconds = excluded.recent_threshold_seconds,
        exchange_id = coalesce(excluded.exchange_id, data_sources.exchange_id),
        discovered_via = coalesce(data_sources.discovered_via, excluded.discovered_via),
        config = data_sources.config || excluded.config,
        updated_at = now()`,
    [
      s.id,
      s.provider,
      s.name,
      s.kind,
      s.endpoint,
      s.format,
      s.authRequired ?? false,
      s.license ?? null,
      s.refreshIntervalSeconds ?? null,
      s.liveThresholdSeconds ?? null,
      s.recentThresholdSeconds ?? null,
      s.exchangeId ?? null,
      s.discoveredVia ?? null,
      JSON.stringify(s.config ?? {}),
    ],
  );
}

export async function getSource(db: Db, id: string): Promise<SourceRow | null> {
  const r = await db.query<Record<string, unknown>>("select * from data_sources where id = $1", [id]);
  return r.rows[0] ? rowToSource(r.rows[0]) : null;
}

export function rowToSource(r: Record<string, unknown>): SourceRow {
  return {
    id: r.id as string,
    provider: r.provider as SourceRow["provider"],
    name: r.name as string,
    kind: r.kind as SourceRow["kind"],
    endpoint: r.endpoint as string,
    format: r.format as string,
    authRequired: r.auth_required as boolean,
    license: (r.license as string) ?? null,
    refreshIntervalSeconds: (r.refresh_interval_seconds as number) ?? null,
    liveThresholdSeconds: (r.live_threshold_seconds as number) ?? null,
    recentThresholdSeconds: (r.recent_threshold_seconds as number) ?? null,
    exchangeId: (r.exchange_id as number) ?? null,
    discoveredVia: (r.discovered_via as string) ?? null,
    config: (r.config as Record<string, unknown>) ?? {},
    verification: r.verification as Verification,
    health: r.health as Health,
    circuit_state: r.circuit_state as SourceRow["circuit_state"],
    consecutive_failures: Number(r.consecutive_failures ?? 0),
    last_attempt_at: r.last_attempt_at ? new Date(r.last_attempt_at as string) : null,
    last_success_at: r.last_success_at ? new Date(r.last_success_at as string) : null,
  };
}

export async function recordSuccess(
  db: Db,
  id: string,
  o: {
    at: Date;
    httpStatus: number | null;
    ms: number | null;
    latestObservationAt?: Date | null;
    health?: Health;
    healthReason?: string | null;
    verification?: Verification;
  },
): Promise<void> {
  await db.query(
    `update data_sources set
       last_attempt_at = $2::timestamptz, last_success_at = $2::timestamptz, last_http_status = $3::int, last_response_ms = $4::int,
       avg_response_ms = case when avg_response_ms is null then $4::int else round(avg_response_ms * 0.8 + coalesce($4::int, avg_response_ms) * 0.2)::int end,
       latest_observation_at = greatest(latest_observation_at, $5::timestamptz),
       health = $6::text, health_reason = $7::text, verification = $8::text,
       circuit_state = 'closed', consecutive_failures = 0, last_error = null, updated_at = now()
     where id = $1`,
    [id, o.at, o.httpStatus, o.ms, o.latestObservationAt ?? null, o.health ?? "healthy", o.healthReason ?? null, o.verification ?? "verified"],
  );
}

export async function recordFailure(
  db: Db,
  id: string,
  o: { at: Date; httpStatus: number | null; ms: number | null; error: string; circuit: { circuit_state: string; consecutive_failures: number }; verification: Verification; health: Health },
): Promise<void> {
  await db.query(
    `update data_sources set
       last_attempt_at = $2::timestamptz, last_http_status = $3::int, last_response_ms = $4::int, last_error = $5::text,
       circuit_state = $6::text, consecutive_failures = $7::int,
       verification = case when verification = 'verified' and $8::text = 'unavailable' then 'verified' else $8::text end,
       health = $9::text, health_reason = $5::text, updated_at = now()
     where id = $1`,
    [id, o.at, o.httpStatus, o.ms, o.error.slice(0, 500), o.circuit.circuit_state, o.circuit.consecutive_failures, o.verification, o.health],
  );
}

const RAW_EXCERPT_BYTES = 64 * 1024;

/** Keep only the latest raw response per source, truncated. Never store request headers (credentials). */
export async function saveRawResponse(db: Db, sourceId: string, res: HttpResponse): Promise<void> {
  const sha = createHash("sha256").update(res.text).digest("hex");
  await db.query(
    `insert into source_raw_responses (source_id, fetched_at, url, http_status, content_type, bytes, sha256, body_excerpt)
     values ($1,$2,$3,$4,$5,$6,$7,$8)
     on conflict (source_id) do update set fetched_at = excluded.fetched_at, url = excluded.url,
       http_status = excluded.http_status, content_type = excluded.content_type, bytes = excluded.bytes,
       sha256 = excluded.sha256, body_excerpt = excluded.body_excerpt`,
    [sourceId, res.fetchedAt, stripSecrets(res.url), res.status, res.contentType, res.bytes, sha, res.text.slice(0, RAW_EXCERPT_BYTES)],
  );
}

/** Remove credential-looking query parameters from URLs before persisting or displaying them. */
export function stripSecrets(url: string): string {
  try {
    const u = new URL(url);
    for (const k of [...u.searchParams.keys()]) if (/key|token|secret|password|auth/i.test(k)) u.searchParams.set(k, "REDACTED");
    return u.toString();
  } catch {
    return url;
  }
}

/** Insert measurements idempotently. Existing observations are never overwritten. */
export async function insertMeasurements(db: Db, rows: MeasurementRow[]): Promise<number> {
  let inserted = 0;
  for (const part of chunk(rows, 1000)) {
    const r = await db.query<{ n: number }>(
      `with ins as (
         insert into traffic_measurements (exchange_id, source_id, ts, interval_seconds, inbound_bps, outbound_bps, total_bps,
           peak_inbound_bps, peak_outbound_bps, peak_total_bps, measurement_type, raw_unit, source_reference, quality_flags)
         select exchange_id, source_id, ts, interval_seconds, inbound_bps, outbound_bps, total_bps,
           peak_inbound_bps, peak_outbound_bps, peak_total_bps, measurement_type, raw_unit, source_reference,
           coalesce(quality_flags, '{}')
         from jsonb_to_recordset($1::jsonb) as x(exchange_id bigint, source_id text, ts timestamptz, interval_seconds int,
           inbound_bps bigint, outbound_bps bigint, total_bps bigint, peak_inbound_bps bigint, peak_outbound_bps bigint,
           peak_total_bps bigint, measurement_type text, raw_unit text, source_reference text, quality_flags text[])
         on conflict (exchange_id, source_id, ts, interval_seconds) do nothing
         returning 1)
       select count(*)::int as n from ins`,
      [JSON.stringify(part)],
    );
    inserted += Number(r.rows[0]?.n ?? 0);
  }
  return inserted;
}

export async function upsertMetadata(
  db: Db,
  rows: { exchange_id: number; source_id: string; metric: string; observed_on: string; value_numeric?: number | null; value_text?: string | null }[],
): Promise<number> {
  // One statement may not upsert the same key twice; keep the last row for each key.
  const byKey = new Map<string, (typeof rows)[number]>();
  for (const r of rows) byKey.set(`${r.exchange_id}|${r.source_id}|${r.metric}|${r.observed_on}`, r);
  rows = [...byKey.values()];
  let n = 0;
  for (const part of chunk(rows, 1000)) {
    await db.query(
      `insert into exchange_metadata (exchange_id, source_id, metric, observed_on, value_numeric, value_text)
       select exchange_id, source_id, metric, observed_on, value_numeric, value_text
       from jsonb_to_recordset($1::jsonb) as x(exchange_id bigint, source_id text, metric text, observed_on date, value_numeric double precision, value_text text)
       on conflict (exchange_id, source_id, metric, observed_on) do update
         set value_numeric = excluded.value_numeric, value_text = excluded.value_text, observed_at = now()`,
      [JSON.stringify(part)],
    );
    n += part.length;
  }
  return n;
}

export async function startJob(db: Db, jobType: string, trigger: string): Promise<number> {
  const r = await db.query<{ id: number }>("insert into ingestion_jobs (job_type, trigger) values ($1,$2) returning id", [jobType, trigger]);
  return Number(r.rows[0].id);
}

export async function finishJob(db: Db, id: number, status: "succeeded" | "partial" | "failed", stats: unknown, error?: string): Promise<void> {
  await db.query("update ingestion_jobs set status=$2, finished_at=now(), stats=$3::jsonb, error=$4 where id=$1", [
    id,
    status,
    JSON.stringify(stats ?? {}),
    error ?? null,
  ]);
}

export async function writeLog(
  db: Db,
  jobId: number | null,
  level: "info" | "warn" | "error",
  message: string,
  extra: { sourceId?: string; httpStatus?: number | null; durationMs?: number | null; details?: unknown } = {},
): Promise<void> {
  await db.query(
    "insert into ingestion_logs (job_id, source_id, level, message, http_status, duration_ms, details) values ($1,$2,$3,$4,$5,$6,$7::jsonb)",
    [jobId, extra.sourceId ?? null, level, message.slice(0, 2000), extra.httpStatus ?? null, extra.durationMs ?? null, extra.details === undefined ? null : JSON.stringify(extra.details)],
  );
}

export async function providerHealth(db: Db, provider: string): Promise<SourceHealth[]> {
  const r = await db.query<SourceHealth>(
    `select id, provider, health, verification, last_success_at, last_error, avg_response_ms, latest_observation_at
     from data_sources where provider = $1 order by id`,
    [provider],
  );
  return r.rows;
}
