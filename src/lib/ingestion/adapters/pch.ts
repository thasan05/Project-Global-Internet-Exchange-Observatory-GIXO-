/**
 * Packet Clearing House IXP directory. https://www.pch.net/ixp/data
 * Licence: CC BY-NC-SA 3.0 — attribution required, non-commercial, share-alike.
 * Traffic fields (traf = peak, avg, trgh = trough) are operator-reported periodic snapshots in kbps.
 * They are stored as `periodic_snapshot`, never counted as LIVE, and checked against provisioned capacity.
 */
import { z } from "zod";
import { countryCode, regionFor } from "../../geo/countries";
import { THRESHOLDS } from "../freshness";
import { SourceError } from "../http";
import type { HttpResponse } from "../http";
import { resolveExchanges } from "../resolve";
import { chunk, insertMeasurements, providerHealth, upsertMetadata } from "../store";
import { parseUtc, toBps } from "../units";
import type { IngestContext, MeasurementRow, SourceAdapter, SourceDescriptor, StoreResult } from "../types";

const URL_ACTIVE = "https://www.pch.net/api/ixp/directory/Active";
const str = z.union([z.string(), z.number()]).nullable().optional();
const Row = z.object({ id: z.union([z.string(), z.number()]), name: z.string(), ctry: str, cit: str, url: str, lat: str, lon: str, prts: str, prfs: str, traf: str, avg: str, trgh: str, updt: str, date: str });
export type PchRow = z.infer<typeof Row>;

export interface PchRecord {
  pchId: string;
  name: string;
  country: string | null;
  city: string | null;
  website: string | null;
  lat: number | null;
  lon: number | null;
  ports: number | null;
  prefixes: number | null;
  peakBps: number | null;
  avgBps: number | null;
  updated: Date | null;
}

const num = (v: unknown) => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

export function normalizePchRow(r: PchRow): PchRecord {
  const lat = num(r.lat);
  const lon = num(r.lon);
  const validCoord = lat !== null && lon !== null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0);
  const peak = toBps(r.traf, "kbps");
  const avg = toBps(r.avg, "kbps");
  return {
    pchId: String(r.id),
    name: r.name.trim(),
    country: countryCode(r.ctry == null ? null : String(r.ctry)),
    city: r.cit == null ? null : String(r.cit).trim() || null,
    website: r.url == null ? null : String(r.url) || null,
    lat: validCoord ? lat : null,
    lon: validCoord ? lon : null,
    ports: num(r.prts),
    prefixes: num(r.prfs),
    // PCH uses 0 for "not reported"; treat it as missing rather than as zero traffic.
    peakBps: peak && peak > 0 ? peak : null,
    avgBps: avg && avg > 0 ? avg : null,
    updated: parseUtc(r.updt == null ? null : String(r.updt)),
  };
}

export class PchAdapter implements SourceAdapter<PchRow[], PchRecord[]> {
  readonly provider = "pch" as const;
  readonly settings = { timeoutMs: 60_000, retries: 2, refreshIntervalSeconds: 86400, authRequired: false };

  async discover(): Promise<SourceDescriptor[]> {
    return [
      {
        id: "pch:directory",
        provider: "pch",
        name: "PCH IXP directory (active exchanges)",
        kind: "directory",
        endpoint: URL_ACTIVE,
        format: "JSON",
        license: "CC BY-NC-SA 3.0 Unported — © Packet Clearing House",
        refreshIntervalSeconds: 86400,
        liveThresholdSeconds: null,
        recentThresholdSeconds: THRESHOLDS.pch.recentSeconds,
      },
    ];
  }

  async fetch(ctx: IngestContext): Promise<HttpResponse[]> {
    return [await ctx.http.request(URL_ACTIVE, { timeoutMs: this.settings.timeoutMs, retries: this.settings.retries })];
  }

  validate(responses: HttpResponse[]): PchRow[] {
    const res = responses[0];
    let body: unknown;
    try {
      body = JSON.parse(res.text);
    } catch {
      throw new SourceError("not JSON", "schema", res.url, res.status, res.ms);
    }
    if (!Array.isArray(body)) throw new SourceError("expected an array", "schema", res.url, res.status, res.ms);
    const rows = body.map((b) => Row.safeParse(b)).filter((p) => p.success).map((p) => p.data!);
    if (body.length && rows.length < body.length * 0.95) throw new SourceError("too many rows failed validation", "schema", res.url, res.status, res.ms);
    return rows;
  }

  normalize(raw: PchRow[]): PchRecord[] {
    return raw.map(normalizePchRow).filter((r) => r.name);
  }

  async store(ctx: IngestContext, source: SourceDescriptor, recs: PchRecord[]): Promise<StoreResult> {
    const db = ctx.db;
    const resolved = await resolveExchanges(
      db,
      "pch",
      recs.map((r) => ({ externalId: r.pchId, name: r.name, country: r.country, city: r.city, website: r.website, allowAttributeMatch: true, raw: { lat: r.lat, lon: r.lon } })),
    );
    // Coordinates only where no better (facility-derived) location exists.
    const coords = recs.filter((r) => r.lat !== null).map((r) => ({ id: resolved.map.get(r.pchId)!, lat: r.lat, lon: r.lon }));
    for (const part of chunk(coords, 500)) {
      await db.query(
        `update exchanges e set latitude = u.lat, longitude = u.lon, coord_source = 'pch', updated_at = now()
         from jsonb_to_recordset($1::jsonb) as u(id bigint, lat double precision, lon double precision)
         where e.id = u.id and (e.latitude is null or e.coord_source = 'pch')`,
        [JSON.stringify(part)],
      );
    }
    // Fill region for records PCH created.
    const regions = recs.map((r) => ({ id: resolved.map.get(r.pchId)!, region: regionFor(r.country) })).filter((r) => r.region);
    for (const part of chunk(regions, 1000)) {
      await db.query(
        "update exchanges e set region = u.region from jsonb_to_recordset($1::jsonb) as u(id bigint, region text) where e.id = u.id and e.region is null",
        [JSON.stringify(part)],
      );
    }

    const today = ctx.now().toISOString().slice(0, 10);
    const meta: Parameters<typeof upsertMetadata>[1] = [];
    for (const r of recs) {
      const id = resolved.map.get(r.pchId)!;
      if (r.ports !== null) meta.push({ exchange_id: id, source_id: source.id, metric: "pch_reported_participants", observed_on: today, value_numeric: r.ports });
      if (r.prefixes !== null) meta.push({ exchange_id: id, source_id: source.id, metric: "pch_reported_prefixes", observed_on: today, value_numeric: r.prefixes });
    }
    await upsertMetadata(db, meta);

    const rows: MeasurementRow[] = recs
      .filter((r) => r.updated && (r.peakBps || r.avgBps))
      .map((r) => ({
        exchange_id: resolved.map.get(r.pchId)!,
        source_id: source.id,
        ts: r.updated!.toISOString(),
        interval_seconds: 0,
        inbound_bps: null,
        outbound_bps: null,
        total_bps: r.avgBps,
        peak_inbound_bps: null,
        peak_outbound_bps: null,
        peak_total_bps: r.peakBps,
        measurement_type: "periodic_snapshot",
        raw_unit: "kbps",
        source_reference: `${URL_ACTIVE}#id=${r.pchId}`,
        quality_flags: [],
      }));
    const inserted = await insertMeasurements(db, rows);
    // Plausibility: a reported peak above the exchange's provisioned member port capacity cannot be right
    // (older PCH entries appear to use a different unit). Flag rather than silently correct.
    await db.query(
      `update traffic_measurements t set quality_flags = array_append(t.quality_flags, 'exceeds_provisioned_capacity')
       from (select distinct on (exchange_id) exchange_id, value_numeric from exchange_metadata
             where metric = 'peeringdb_provisioned_capacity_bps' order by exchange_id, observed_on desc) c
       where t.source_id = $1 and t.exchange_id = c.exchange_id
         and greatest(coalesce(t.peak_total_bps,0), coalesce(t.total_bps,0)) > c.value_numeric
         and not ('exceeds_provisioned_capacity' = any(t.quality_flags))`,
      [source.id],
    );
    const flagged = await db.query<{ n: number }>("select count(*)::int as n from traffic_measurements where source_id=$1 and 'exceeds_provisioned_capacity' = any(quality_flags)", [source.id]);
    return {
      rows: recs.length,
      details: { records: recs.length, created: resolved.created, matched: resolved.matched, ambiguous: resolved.ambiguous.length, snapshotsInserted: inserted, snapshotsWithTraffic: rows.length, flaggedImplausible: flagged.rows[0]?.n ?? 0 },
    };
  }

  getHealth(ctx: IngestContext) {
    return providerHealth(ctx.db, this.provider);
  }
}
