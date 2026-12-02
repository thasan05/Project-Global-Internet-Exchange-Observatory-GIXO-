/**
 * IX-F Member Export (https://github.com/euro-ix/json-schemas) — authoritative member lists and
 * provisioned port speeds, published by each exchange. URLs are discovered through IXPDB.
 * Classification: metadata only. if_speed is in Mbps and is capacity, not utilisation.
 */
import { z } from "zod";
import { SourceError } from "../http";
import type { HttpResponse } from "../http";
import { chunk, providerHealth, rowToSource, upsertMetadata } from "../store";
import { parseUtc, toBps } from "../units";
import type { IngestContext, SourceAdapter, SourceDescriptor, StoreResult } from "../types";

const IxpEntry = z.object({ ixp_id: z.union([z.number(), z.string()]), peeringdb_id: z.union([z.number(), z.string()]).nullable().optional(), shortname: z.string().nullable().optional(), name: z.string().nullable().optional() }).passthrough();
const IfEntry = z.object({ if_speed: z.union([z.number(), z.string()]).nullable().optional() }).passthrough();
const Conn = z.object({ ixp_id: z.union([z.number(), z.string()]), state: z.string().nullable().optional(), if_list: z.array(IfEntry).nullable().optional() }).passthrough();
const Member = z.object({ asnum: z.union([z.number(), z.string()]), name: z.string().nullable().optional(), connection_list: z.array(Conn).nullable().optional() }).passthrough();
const Export = z.object({ version: z.string().optional(), timestamp: z.string().nullable().optional(), ixp_list: z.array(IxpEntry), member_list: z.array(Member) }).passthrough();
export type IxfExport = z.infer<typeof Export>;

export interface IxfNormalized {
  version: string | null;
  timestamp: Date | null;
  /** IX-F ixp_id → PeeringDB id (if the export declares one) */
  ixps: { ixpId: string; peeringdbId: number | null; name: string | null }[];
  members: { ixpId: string; asn: number; name: string | null; speedBps: number | null; ports: number }[];
}

export function normalizeIxf(raw: IxfExport): IxfNormalized {
  const agg = new Map<string, { ixpId: string; asn: number; name: string | null; speedBps: number | null; ports: number }>();
  for (const m of raw.member_list) {
    const asn = Number(m.asnum);
    if (!Number.isSafeInteger(asn) || asn <= 0) continue;
    for (const c of m.connection_list ?? []) {
      if (c.state && !/^(active|connected)$/i.test(c.state)) continue;
      const key = `${c.ixp_id}:${asn}`;
      const cur = agg.get(key) ?? { ixpId: String(c.ixp_id), asn, name: m.name ?? null, speedBps: null, ports: 0 };
      for (const i of c.if_list ?? []) {
        const s = toBps(i.if_speed, "Mbps");
        if (s && s > 0) cur.speedBps = (cur.speedBps ?? 0) + s;
        cur.ports++;
      }
      agg.set(key, cur);
    }
  }
  return {
    version: raw.version ?? null,
    timestamp: parseUtc(raw.timestamp ?? null),
    ixps: raw.ixp_list.map((x) => {
      const pdb = Number(x.peeringdb_id);
      return { ixpId: String(x.ixp_id), peeringdbId: Number.isSafeInteger(pdb) && pdb > 0 ? pdb : null, name: x.name ?? x.shortname ?? null };
    }),
    members: [...agg.values()],
  };
}

export class IxfAdapter implements SourceAdapter<IxfExport, IxfNormalized> {
  readonly provider = "ixf" as const;
  readonly settings = { timeoutMs: 45_000, retries: 1, refreshIntervalSeconds: 86400, authRequired: false };

  constructor(private readonly limit: number | null = null) {}

  async discover(ctx: IngestContext): Promise<SourceDescriptor[]> {
    const r = await ctx.db.query<Record<string, unknown>>(
      `select * from data_sources where provider = 'ixf' and enabled
       order by last_success_at asc nulls first, id ${this.limit ? `limit ${Number(this.limit)}` : ""}`,
    );
    return r.rows.map(rowToSource);
  }

  async fetch(ctx: IngestContext, source: SourceDescriptor): Promise<HttpResponse[]> {
    return [await ctx.http.request(source.endpoint, { timeoutMs: this.settings.timeoutMs, retries: this.settings.retries, maxBytes: 40 * 1024 * 1024 })];
  }

  validate(responses: HttpResponse[]): IxfExport {
    const res = responses[0];
    let body: unknown;
    try {
      body = JSON.parse(res.text);
    } catch {
      throw new SourceError(`not JSON (content-type: ${res.contentType || "unknown"})`, "schema", res.url, res.status, res.ms);
    }
    const p = Export.safeParse(body);
    if (!p.success) throw new SourceError("does not match the IX-F member export schema (ixp_list / member_list)", "schema", res.url, res.status, res.ms);
    return p.data;
  }

  normalize(raw: IxfExport): IxfNormalized {
    return normalizeIxf(raw);
  }

  async store(ctx: IngestContext, source: SourceDescriptor, norm: IxfNormalized): Promise<StoreResult> {
    const db = ctx.db;
    const runStart = ctx.now();
    const pdbIds = norm.ixps.map((x) => x.peeringdbId).filter((x): x is number => x !== null);
    const refs = pdbIds.length
      ? (await db.query<{ external_id: string; exchange_id: number }>("select external_id, exchange_id from exchange_source_refs where provider='peeringdb' and external_id = any($1::text[])", [pdbIds.map(String)])).rows
      : [];
    const byPdb = new Map(refs.map((r) => [Number(r.external_id), Number(r.exchange_id)]));
    const ixpToExchange = new Map<string, number>();
    for (const x of norm.ixps) {
      const viaPdb = x.peeringdbId ? byPdb.get(x.peeringdbId) : undefined;
      if (viaPdb) ixpToExchange.set(x.ixpId, viaPdb);
    }
    // A single-IXP export registered for exactly one exchange can be linked without a PeeringDB id.
    if (ixpToExchange.size === 0 && norm.ixps.length === 1 && source.exchangeId) ixpToExchange.set(norm.ixps[0].ixpId, source.exchangeId);

    const rows = norm.members
      .filter((m) => ixpToExchange.has(m.ixpId))
      .map((m) => ({ exchange_id: ixpToExchange.get(m.ixpId)!, asn: m.asn, member_name: m.name, port_speed_bps: m.speedBps, port_count: m.ports }));
    // Merge members that appear on several IX-F ixp_ids mapped to the same exchange.
    const merged = new Map<string, (typeof rows)[number]>();
    for (const r of rows) {
      const k = `${r.exchange_id}:${r.asn}`;
      const cur = merged.get(k);
      if (!cur) merged.set(k, { ...r });
      else {
        cur.port_speed_bps = (cur.port_speed_bps ?? 0) + (r.port_speed_bps ?? 0) || null;
        cur.port_count += r.port_count;
      }
    }
    const final = [...merged.values()];
    for (const part of chunk(final, 1000)) {
      await db.query(
        `insert into exchange_members (exchange_id, asn, provider, member_name, port_speed_bps, port_count)
         select exchange_id, asn, 'ixf', member_name, port_speed_bps, port_count
         from jsonb_to_recordset($1::jsonb) as x(exchange_id bigint, asn bigint, member_name text, port_speed_bps bigint, port_count int)
         on conflict (exchange_id, asn, provider) do update set member_name = excluded.member_name, port_speed_bps = excluded.port_speed_bps,
           port_count = excluded.port_count, last_seen_at = now()`,
        [JSON.stringify(part)],
      );
    }
    const exIds = [...new Set(ixpToExchange.values())];
    if (exIds.length) {
      await db.query("delete from exchange_members where provider='ixf' and exchange_id = any($1::bigint[]) and last_seen_at < $2", [exIds, runStart]);
      await db.query("update data_sources set config = config || $2::jsonb where id = $1", [source.id, JSON.stringify({ linkedExchangeIds: exIds })]);
    }

    const today = runStart.toISOString().slice(0, 10);
    const per = new Map<number, { asns: Set<number>; cap: number; n: number }>();
    for (const r of final) {
      const c = per.get(r.exchange_id) ?? { asns: new Set(), cap: 0, n: 0 };
      c.asns.add(r.asn);
      if (r.port_speed_bps) {
        c.cap += r.port_speed_bps;
        c.n++;
      }
      per.set(r.exchange_id, c);
    }
    const meta: Parameters<typeof upsertMetadata>[1] = [];
    for (const [ex, c] of per) {
      meta.push({ exchange_id: ex, source_id: source.id, metric: "ixf_member_asn_count", observed_on: today, value_numeric: c.asns.size });
      if (c.n) meta.push({ exchange_id: ex, source_id: source.id, metric: "ixf_provisioned_capacity_bps", observed_on: today, value_numeric: c.cap });
    }
    await upsertMetadata(db, meta);
    const unlinked = norm.ixps.filter((x) => !ixpToExchange.has(x.ixpId)).length;
    return {
      rows: final.length,
      latestObservationAt: norm.timestamp,
      health: unlinked === norm.ixps.length ? "degraded" : "healthy",
      healthReason: unlinked === norm.ixps.length ? "export parsed but none of its IXPs could be linked to a known exchange" : null,
      details: { version: norm.version, ixps: norm.ixps.length, linkedIxps: norm.ixps.length - unlinked, members: final.length },
    };
  }

  getHealth(ctx: IngestContext) {
    return providerHealth(ctx.db, this.provider);
  }
}
