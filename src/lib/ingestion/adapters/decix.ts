/**
 * DE-CIX public traffic API (powers the graphs on https://www.de-cix.net/en/locations/<city>/statistics).
 * GET https://www.de-cix.net/api/traffic/{CODE}/{2days|1month|1year|5years}
 * → { meta: {...}, traffic: [{ clock: <unix ms>, value: <bps> }] }
 * The series is AGGREGATE throughput: it is stored as total_bps; inbound/outbound stay NULL (never split).
 * Location codes are discovered from the public location pages, not hard-coded.
 */
import { z } from "zod";
import { THRESHOLDS } from "../freshness";
import { SourceError } from "../http";
import type { HttpResponse } from "../http";
import { normalizeName } from "../names";
import { insertMeasurements, providerHealth, recordFailure, recordSuccess, rowToSource, upsertMetadata, upsertSource, writeLog } from "../store";
import { fromUnixMillis, inferIntervals, toBps } from "../units";
import type { IngestContext, MeasurementRow, SourceAdapter, SourceDescriptor, StoreResult } from "../types";
import { latestFor, staleness } from "./grapher";

const ORIGIN = "https://www.de-cix.net";
export type DecixPeriod = "2days" | "1month" | "1year";

const Body = z.object({
  meta: z.record(z.string(), z.union([z.number(), z.string(), z.null()])).optional(),
  traffic: z.array(z.object({ clock: z.union([z.number(), z.string()]), value: z.union([z.number(), z.string(), z.null()]) })),
});
export type DecixBody = z.infer<typeof Body>;

export function extractLocationSlugs(html: string): string[] {
  return [...new Set([...html.matchAll(/href="\/en\/locations\/([a-z0-9-]+)\/?"/gi)].map((m) => m[1].toLowerCase()))];
}

export function extractTrafficCodes(html: string): string[] {
  return [...new Set([...html.matchAll(/\/api\/traffic\/([A-Za-z0-9_-]+)\/(?:2days|1month|1year|5years)/g)].map((m) => m[1]))];
}

export function slugToCity(slug: string): string {
  return slug
    .split("-")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

/** Directory-time discovery: scrape location pages for traffic codes and link each code to a PeeringDB exchange. */
export async function discoverDecix(ctx: IngestContext): Promise<{ codes: number; linked: number; unlinked: string[] }> {
  const dirId = "decix:locations";
  await upsertSource(ctx.db, {
    id: dirId,
    provider: "decix",
    name: "DE-CIX location index (traffic API discovery)",
    kind: "directory",
    endpoint: `${ORIGIN}/en/locations`,
    format: "HTML",
    license: "© DE-CIX Management GmbH; public statistics pages",
    refreshIntervalSeconds: 86400,
  });
  const started = Date.now();
  let index: HttpResponse;
  try {
    index = await ctx.http.request(`${ORIGIN}/en/locations`, { timeoutMs: 30_000, retries: 2 });
  } catch (e) {
    const err = e as SourceError;
    await recordFailure(ctx.db, dirId, { at: ctx.now(), httpStatus: err.status ?? null, ms: err.ms ?? null, error: err.message, circuit: { circuit_state: "closed", consecutive_failures: 1 }, verification: "unavailable", health: "failing" });
    await writeLog(ctx.db, ctx.jobId, "error", `DE-CIX discovery failed: ${err.message}`, { sourceId: dirId });
    return { codes: 0, linked: 0, unlinked: [] };
  }
  const slugs = extractLocationSlugs(index.text);
  const candidates = (
    await ctx.db.query<{ id: number; name: string; city: string | null }>(
      "select id, name, city from exchanges e where exists (select 1 from exchange_source_refs r where r.exchange_id=e.id and r.provider='peeringdb') and name ilike 'DE-CIX%'",
    )
  ).rows;
  let codes = 0;
  let linked = 0;
  const unlinked: string[] = [];
  for (const slug of slugs) {
    let page: HttpResponse;
    try {
      page = await ctx.http.request(`${ORIGIN}/en/locations/${slug}/statistics`, { timeoutMs: 20_000, retries: 1, acceptStatuses: [404] });
    } catch {
      continue;
    }
    if (page.status !== 200) continue;
    const city = slugToCity(slug);
    for (const code of extractTrafficCodes(page.text)) {
      codes++;
      // Link only on an exact normalised name match "DE-CIX <City>", or a unique DE-CIX exchange in that city.
      const want = normalizeName(`DE-CIX ${city}`);
      let match = candidates.filter((c) => normalizeName(c.name) === want);
      if (match.length !== 1) match = candidates.filter((c) => normalizeName(c.city) === normalizeName(city));
      const exchangeId = match.length === 1 ? Number(match[0].id) : null;
      if (exchangeId) {
        linked++;
        await ctx.db.query(
          `insert into exchange_source_refs (exchange_id, provider, external_id, match_method) values ($1,'decix',$2,'decix_name')
           on conflict (provider, external_id) do update set last_seen_at = now()`,
          [exchangeId, code],
        );
      } else unlinked.push(`${code} (${city})`);
      await upsertSource(ctx.db, {
        id: `decix:${code}`,
        provider: "decix",
        name: `DE-CIX ${city} aggregate traffic (${code})`,
        kind: "traffic",
        endpoint: `${ORIGIN}/api/traffic/${code}`,
        format: "JSON {meta, traffic[{clock ms, value bps}]}",
        license: "© DE-CIX Management GmbH; public statistics",
        refreshIntervalSeconds: 900,
        liveThresholdSeconds: THRESHOLDS.decix.liveSeconds,
        recentThresholdSeconds: THRESHOLDS.decix.recentSeconds,
        exchangeId,
        discoveredVia: `${ORIGIN}/en/locations/${slug}/statistics`,
        config: { code, slug, city },
      });
    }
  }
  await recordSuccess(ctx.db, dirId, { at: ctx.now(), httpStatus: index.status, ms: Date.now() - started, verification: "verified", health: "healthy" });
  await writeLog(ctx.db, ctx.jobId, "info", `DE-CIX discovery: ${slugs.length} location pages, ${codes} traffic codes, ${linked} linked`, { sourceId: dirId, details: { unlinked } });
  return { codes, linked, unlinked };
}

export interface DecixNormalized {
  rows: MeasurementRow[];
  meta: Record<string, number>;
  received: number;
}

export class DecixAdapter implements SourceAdapter<DecixBody, DecixNormalized> {
  readonly provider = "decix" as const;
  readonly settings = { timeoutMs: 20_000, retries: 2, refreshIntervalSeconds: 900, authRequired: false, hostSpacingMs: { "www.de-cix.net": 500 } };

  constructor(readonly period: DecixPeriod = "2days") {}

  async discover(ctx: IngestContext): Promise<SourceDescriptor[]> {
    const r = await ctx.db.query<Record<string, unknown>>("select * from data_sources where provider='decix' and kind='traffic' and enabled order by id");
    return r.rows.map(rowToSource);
  }

  async fetch(ctx: IngestContext, source: SourceDescriptor): Promise<HttpResponse[]> {
    return [await ctx.http.request(`${source.endpoint}/${this.period}`, { timeoutMs: this.settings.timeoutMs, retries: this.settings.retries })];
  }

  validate(responses: HttpResponse[]): DecixBody {
    const res = responses[0];
    let body: unknown;
    try {
      body = JSON.parse(res.text);
    } catch {
      throw new SourceError("not JSON", "schema", res.url, res.status, res.ms);
    }
    const p = Body.safeParse(body);
    if (!p.success) throw new SourceError("expected {meta, traffic:[{clock, value}]}", "schema", res.url, res.status, res.ms);
    return p.data;
  }

  normalize(raw: DecixBody, source: SourceDescriptor): DecixNormalized {
    const pts = raw.traffic
      .map((p) => ({ t: fromUnixMillis(p.clock), v: toBps(p.value, "bps") }))
      .filter((p) => p.t && p.v !== null && p.v > 0)
      .sort((a, b) => a.t!.getTime() - b.t!.getTime());
    const uniq = pts.filter((p, i) => i === 0 || p.t!.getTime() !== pts[i - 1].t!.getTime());
    const intervals = inferIntervals(uniq.map((p) => p.t!.getTime() / 1000));
    const meta: Record<string, number> = {};
    for (const [k, v] of Object.entries(raw.meta ?? {})) {
      const n = toBps(v, "bps");
      if (n !== null) meta[k] = n;
    }
    return {
      received: raw.traffic.length,
      meta,
      rows: source.exchangeId
        ? uniq.map((p, i) => ({
            exchange_id: source.exchangeId!,
            source_id: source.id,
            ts: p.t!.toISOString(),
            interval_seconds: intervals[i],
            inbound_bps: null,
            outbound_bps: null,
            total_bps: p.v,
            peak_inbound_bps: null,
            peak_outbound_bps: null,
            peak_total_bps: null,
            measurement_type: "measured_aggregate",
            raw_unit: "bps",
            source_reference: `${source.endpoint}/${this.period}`,
            quality_flags: [],
          }))
        : [],
    };
  }

  async store(ctx: IngestContext, source: SourceDescriptor, norm: DecixNormalized): Promise<StoreResult> {
    if (!source.exchangeId) return { rows: 0, health: "degraded", healthReason: "feed not linked to an exchange" };
    const inserted = await insertMeasurements(ctx.db, norm.rows);
    const today = ctx.now().toISOString().slice(0, 10);
    if (norm.meta["all-time-peak"])
      await upsertMetadata(ctx.db, [{ exchange_id: source.exchangeId, source_id: source.id, metric: "reported_all_time_peak_bps", observed_on: today, value_numeric: norm.meta["all-time-peak"] }]);
    const latest = await latestFor(ctx, source.id);
    const details = { period: this.period, received: norm.received, usable: norm.rows.length, inserted };
    if (!norm.rows.length) return { rows: 0, latestObservationAt: latest, health: "degraded", healthReason: "endpoint responds but returned no samples", details };
    return { rows: inserted, latestObservationAt: latest, ...staleness(latest, ctx.now(), THRESHOLDS.decix.liveSeconds!), details };
  }

  getHealth(ctx: IngestContext) {
    return providerHealth(ctx.db, this.provider);
  }
}
