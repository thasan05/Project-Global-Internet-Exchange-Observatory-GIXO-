/**
 * IXP Manager Grapher — public aggregate traffic time-series published by IXP Manager installations.
 * Endpoint shape: https://<host>/grapher/{ixp|infrastructure}?id=N&type=log&category=bits&period={day,week,month,year}
 * Response: JSON array of [unix_ts, avg_in, avg_out, max_in, max_out].
 * Units: IXP Manager multiplies MRTG bytes/s by 8 for category=bits (app/Utils/Grapher/Mrtg.php::data),
 * so values are already bits per second.
 */
import { z } from "zod";
import { THRESHOLDS } from "../freshness";
import { SourceError } from "../http";
import type { HttpResponse } from "../http";
import { insertMeasurements, providerHealth, rowToSource } from "../store";
import { fromUnixSeconds, inferIntervals, toBps } from "../units";
import type { IngestContext, MeasurementRow, SourceAdapter, SourceDescriptor, StoreResult } from "../types";

export type GrapherPeriod = "day" | "week" | "month" | "year";

const Row = z.array(z.union([z.number(), z.string(), z.null()])).min(3);
const Body = z.array(Row);

/** Build a canonical grapher source from any grapher URL (IXPDB traffic list, PeeringDB url_stats). */
export function grapherSourceFromUrl(url: string | null | undefined, exchangeId: number | null, discoveredVia: string): SourceDescriptor | null {
  if (!url) return null;
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return null;
  }
  if (!/^https?:$/.test(u.protocol)) return null;
  const m = u.pathname.match(/^(.*\/grapher)\/(ixp|infrastructure)\/?$/);
  if (!m) return null;
  const id = u.searchParams.get("id");
  if (id !== null && !/^\d+$/.test(id)) return null;
  const graph = m[2];
  const base = `https://${u.host}${m[1]}/${graph}`;
  const endpoint = `${base}?${id ? `id=${id}&` : ""}type=log&category=bits`;
  return {
    id: `ixp_manager:${u.host}${m[1]}/${graph}${id ? `?id=${id}` : ""}`,
    provider: "ixp_manager",
    name: `IXP Manager grapher — ${u.host} ${graph}${id ? ` #${id}` : ""}`,
    kind: "traffic",
    endpoint,
    format: "JSON (MRTG array)",
    authRequired: false,
    license: "Published by the exchange operator; attribution to the operator",
    refreshIntervalSeconds: 900,
    liveThresholdSeconds: THRESHOLDS.ixp_manager.liveSeconds,
    recentThresholdSeconds: THRESHOLDS.ixp_manager.recentSeconds,
    exchangeId,
    discoveredVia,
    config: { graph, graphId: id },
  };
}

export interface GrapherNormalized {
  rows: MeasurementRow[];
  zeroRows: number;
  totalRows: number;
}

export class GrapherAdapter implements SourceAdapter<(number | string | null)[][], GrapherNormalized> {
  readonly provider = "ixp_manager" as const;
  readonly settings = { timeoutMs: 20_000, retries: 2, refreshIntervalSeconds: 900, authRequired: false };

  constructor(readonly period: GrapherPeriod = "day") {}

  async discover(ctx: IngestContext): Promise<SourceDescriptor[]> {
    const r = await ctx.db.query<Record<string, unknown>>(
      "select * from data_sources where provider = 'ixp_manager' and enabled order by id",
    );
    return r.rows.map(rowToSource);
  }

  async fetch(ctx: IngestContext, source: SourceDescriptor): Promise<HttpResponse[]> {
    return [await ctx.http.request(`${source.endpoint}&period=${this.period}`, { timeoutMs: this.settings.timeoutMs, retries: this.settings.retries, maxBytes: 5 * 1024 * 1024 })];
  }

  validate(responses: HttpResponse[]): (number | string | null)[][] {
    const res = responses[0];
    let body: unknown;
    try {
      body = JSON.parse(res.text);
    } catch {
      throw new SourceError(`not JSON (content-type: ${res.contentType || "unknown"})`, "schema", res.url, res.status, res.ms);
    }
    const p = Body.safeParse(body);
    if (!p.success) throw new SourceError("expected an array of [ts, in, out, max_in, max_out] rows", "schema", res.url, res.status, res.ms);
    return p.data;
  }

  normalize(raw: (number | string | null)[][], source: SourceDescriptor): GrapherNormalized {
    if (!source.exchangeId) return { rows: [], zeroRows: 0, totalRows: raw.length };
    const parsed = raw
      .map((r) => ({
        t: fromUnixSeconds(r[0]),
        inb: toBps(r[1], "bps"),
        out: toBps(r[2], "bps"),
        pin: toBps(r[3], "bps"),
        pout: toBps(r[4], "bps"),
      }))
      .filter((r) => r.t !== null)
      .sort((a, b) => a.t!.getTime() - b.t!.getTime());
    // De-duplicate identical timestamps (keep the first).
    const uniq = parsed.filter((r, i) => i === 0 || r.t!.getTime() !== parsed[i - 1].t!.getTime());
    const intervals = inferIntervals(uniq.map((r) => r.t!.getTime() / 1000));
    let zeroRows = 0;
    const rows: MeasurementRow[] = [];
    uniq.forEach((r, i) => {
      // MRTG writes 0 for unknown data; an all-zero row is treated as a missing observation, not as zero traffic.
      const allZero = !r.inb && !r.out && !r.pin && !r.pout;
      if (allZero || (r.inb === null && r.out === null)) {
        zeroRows++;
        return;
      }
      rows.push({
        exchange_id: source.exchangeId!,
        source_id: source.id,
        ts: r.t!.toISOString(),
        interval_seconds: intervals[i],
        inbound_bps: r.inb,
        outbound_bps: r.out,
        total_bps: null, // never derived by summing directions
        peak_inbound_bps: r.pin && r.pin > 0 ? r.pin : r.inb,
        peak_outbound_bps: r.pout && r.pout > 0 ? r.pout : r.out,
        peak_total_bps: null,
        measurement_type: "measured_directional",
        raw_unit: "bps",
        source_reference: `${source.endpoint}&period=${this.period}`,
        quality_flags: [],
      });
    });
    return { rows, zeroRows, totalRows: raw.length };
  }

  async store(ctx: IngestContext, source: SourceDescriptor, norm: GrapherNormalized): Promise<StoreResult> {
    if (!source.exchangeId) return { rows: 0, health: "degraded", healthReason: "feed not linked to an exchange" };
    const inserted = await insertMeasurements(ctx.db, norm.rows);
    const latest = await latestFor(ctx, source.id);
    const details = { period: this.period, received: norm.totalRows, usable: norm.rows.length, zeroOrEmpty: norm.zeroRows, inserted };
    if (norm.rows.length === 0)
      return { rows: 0, latestObservationAt: latest, health: "degraded", healthReason: `endpoint responds but published no non-zero samples (${norm.zeroRows} zero/empty rows)`, details };
    return { rows: inserted, latestObservationAt: latest, ...staleness(latest, ctx.now(), THRESHOLDS.ixp_manager.liveSeconds!), details };
  }

  getHealth(ctx: IngestContext) {
    return providerHealth(ctx.db, this.provider);
  }
}

export async function latestFor(ctx: IngestContext, sourceId: string): Promise<Date | null> {
  const r = await ctx.db.query<{ t: string | Date | null }>("select max(ts) as t from traffic_measurements where source_id = $1", [sourceId]);
  const t = r.rows[0]?.t;
  return t ? new Date(t) : null;
}

/** A responsive endpoint whose newest sample is older than the live threshold is 'stale', not healthy. */
export function staleness(latest: Date | null, now: Date, liveSeconds: number): Pick<StoreResult, "health" | "healthReason"> {
  if (!latest) return { health: "degraded", healthReason: "no samples stored" };
  const age = (now.getTime() - latest.getTime()) / 1000;
  if (age > liveSeconds) return { health: "stale", healthReason: `newest sample is ${formatAge(age)} old` };
  return { health: "healthy", healthReason: null };
}

export function formatAge(seconds: number): string {
  if (seconds < 3600) return `${Math.round(seconds / 60)} min`;
  if (seconds < 172800) return `${Math.round(seconds / 3600)} h`;
  return `${Math.round(seconds / 86400)} days`;
}
