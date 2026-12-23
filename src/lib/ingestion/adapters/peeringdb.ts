/**
 * PeeringDB — global IXP directory, facilities (coordinates), and per-network port assignments.
 * https://www.peeringdb.com/apidocs/
 * Classification: metadata only. Port speeds are PROVISIONED capacity, never traffic.
 */
import { z } from "zod";
import { regionFor } from "../../geo/countries";
import { SourceError } from "../http";
import type { HttpResponse } from "../http";
import { resolveExchanges } from "../resolve";
import { chunk, providerHealth, upsertMetadata, upsertSource } from "../store";
import { toBps } from "../units";
import type { IngestContext, SourceAdapter, SourceDescriptor, StoreResult } from "../types";
import { grapherSourceFromUrl } from "./grapher";

const BASE = "https://www.peeringdb.com/api";

const Ix = z.object({
  id: z.number(),
  org_id: z.number().nullable().optional(),
  name: z.string(),
  aka: z.string().nullable().optional(),
  name_long: z.string().nullable().optional(),
  city: z.string().nullable().optional(),
  country: z.string().nullable().optional(),
  region_continent: z.string().nullable().optional(),
  website: z.string().nullable().optional(),
  url_stats: z.string().nullable().optional(),
  net_count: z.number().nullable().optional(),
  fac_count: z.number().nullable().optional(),
  status: z.string().optional(),
});
const Fac = z.object({ id: z.number(), name: z.string().nullable().optional(), city: z.string().nullable().optional(), country: z.string().nullable().optional(), latitude: z.number().nullable().optional(), longitude: z.number().nullable().optional() });
const IxFac = z.object({ ix_id: z.number(), fac_id: z.number() });
const Org = z.object({ id: z.number(), name: z.string() });
const NetIxLan = z.object({ ix_id: z.number(), net_id: z.number(), asn: z.number(), speed: z.number().nullable().optional(), is_rs_peer: z.boolean().nullable().optional(), operational: z.boolean().nullable().optional() });
const Net = z.object({ id: z.number(), asn: z.number(), name: z.string().nullable().optional(), info_type: z.string().nullable().optional(), info_scope: z.string().nullable().optional(), website: z.string().nullable().optional() });

export type PdbRaw = {
  ix: z.infer<typeof Ix>[];
  fac: z.infer<typeof Fac>[];
  ixfac: z.infer<typeof IxFac>[];
  org: z.infer<typeof Org>[];
  netixlan: z.infer<typeof NetIxLan>[];
  net: z.infer<typeof Net>[];
};

export interface PdbNormalized {
  exchanges: {
    pdbId: number;
    name: string;
    nameLong: string | null;
    aka: string | null;
    city: string | null;
    country: string | null;
    region: string | null;
    pdbRegion: string | null;
    website: string | null;
    urlStats: string | null;
    operator: string | null;
    netCount: number | null;
    latitude: number | null;
    longitude: number | null;
    facilities: { id: number; name: string | null; city: string | null; country: string | null; latitude: number | null; longitude: number | null }[];
  }[];
  members: { pdbIxId: number; asn: number; speedBps: number | null; ports: number; rsPeer: boolean }[];
  networks: { id: number; asn: number; name: string | null; info_type: string | null; info_scope: string | null; website: string | null }[];
}

function parseList<T>(res: HttpResponse, schema: z.ZodType<T>, label: string): T[] {
  let body: unknown;
  try {
    body = JSON.parse(res.text);
  } catch {
    throw new SourceError(`${label}: not JSON`, "schema", res.url, res.status, res.ms);
  }
  const outer = z.object({ data: z.array(z.unknown()) }).safeParse(body);
  if (!outer.success) throw new SourceError(`${label}: missing data[]`, "schema", res.url, res.status, res.ms);
  const out: T[] = [];
  let bad = 0;
  for (const item of outer.data.data) {
    const p = schema.safeParse(item);
    if (p.success) out.push(p.data);
    else bad++;
  }
  if (outer.data.data.length > 0 && out.length === 0) throw new SourceError(`${label}: no record matched the expected schema`, "schema", res.url, res.status, res.ms);
  if (bad > outer.data.data.length * 0.05) throw new SourceError(`${label}: ${bad} records failed schema validation`, "schema", res.url, res.status, res.ms);
  return out;
}

/** PeeringDB keeps sample records such as "PeeringDB Example IX" (Example Town, Antarctica) in its live data. They are not real. */
export const isPdbExample = (name: string) => /^peeringdb example\b/i.test(name.trim());

export class PeeringDbAdapter implements SourceAdapter<PdbRaw, PdbNormalized> {
  readonly provider = "peeringdb" as const;
  readonly settings = {
    timeoutMs: 90_000,
    retries: 3,
    refreshIntervalSeconds: 86400,
    // Anonymous PeeringDB API access is rate limited; space requests generously.
    hostSpacingMs: { "www.peeringdb.com": 3500 },
    authRequired: false,
    authEnv: "PEERINGDB_API_KEY",
  };

  async discover(): Promise<SourceDescriptor[]> {
    return [
      {
        id: "peeringdb:directory",
        provider: "peeringdb",
        name: "PeeringDB IX / facility / netixlan directory",
        kind: "directory",
        endpoint: `${BASE}/{ix,fac,ixfac,org,netixlan,net}`,
        format: "JSON",
        authRequired: false,
        license: "PeeringDB Acceptable Use Policy (https://www.peeringdb.com/aup)",
        refreshIntervalSeconds: 86400,
      },
    ];
  }

  private headers(ctx: IngestContext): Record<string, string> {
    const key = ctx.env.PEERINGDB_API_KEY;
    return key ? { Authorization: `Api-Key ${key}` } : {};
  }

  async fetch(ctx: IngestContext): Promise<HttpResponse[]> {
    const o = { timeoutMs: this.settings.timeoutMs, retries: this.settings.retries, headers: this.headers(ctx), baseDelayMs: 5000 };
    const ix = await ctx.http.request(`${BASE}/ix?status=ok`, o);
    const fac = await ctx.http.request(`${BASE}/fac?status=ok&fields=id,name,city,country,latitude,longitude`, o);
    const ixfac = await ctx.http.request(`${BASE}/ixfac?status=ok&fields=ix_id,fac_id`, o);
    const netixlan = await ctx.http.request(`${BASE}/netixlan?status=ok&fields=ix_id,net_id,asn,speed,is_rs_peer,operational`, o);
    const net = await ctx.http.request(`${BASE}/net?status=ok&fields=id,asn,name,info_type,info_scope,website`, o);
    // Only the organisations that operate an exchange.
    const orgIds = [...new Set(parseList(ix, Ix, "ix").map((x) => x.org_id).filter((x): x is number => typeof x === "number"))];
    const orgs: HttpResponse[] = [];
    for (const part of chunk(orgIds, 150)) {
      orgs.push(await ctx.http.request(`${BASE}/org?fields=id,name&id__in=${part.join(",")}`, o));
    }
    return [ix, fac, ixfac, netixlan, net, ...orgs];
  }

  validate(responses: HttpResponse[]): PdbRaw {
    const [ix, fac, ixfac, netixlan, net, ...orgs] = responses;
    return {
      ix: parseList(ix, Ix, "ix"),
      fac: parseList(fac, Fac, "fac"),
      ixfac: parseList(ixfac, IxFac, "ixfac"),
      netixlan: parseList(netixlan, NetIxLan, "netixlan"),
      net: parseList(net, Net, "net"),
      org: orgs.flatMap((o) => parseList(o, Org, "org")),
    };
  }

  normalize(raw: PdbRaw): PdbNormalized {
    const facById = new Map(raw.fac.map((f) => [f.id, f]));
    const orgById = new Map(raw.org.map((o) => [o.id, o.name]));
    const facsByIx = new Map<number, typeof raw.fac>();
    for (const l of raw.ixfac) {
      const f = facById.get(l.fac_id);
      if (!f) continue;
      const arr = facsByIx.get(l.ix_id) ?? [];
      arr.push(f);
      facsByIx.set(l.ix_id, arr);
    }
    const exchanges = raw.ix.filter((x) => !isPdbExample(x.name)).map((x) => {
      const facs = facsByIx.get(x.id) ?? [];
      // Centroid of facilities that are in the exchange's own city (avoids remote-peering facilities skewing the point).
      const local = facs.filter((f) => f.latitude != null && f.longitude != null && (!x.city || (f.city ?? "").toLowerCase() === x.city.toLowerCase()));
      const pts = (local.length ? local : facs.filter((f) => f.latitude != null && f.longitude != null && f.country === x.country)) as { latitude: number; longitude: number }[];
      const lat = pts.length ? pts.reduce((a, p) => a + p.latitude, 0) / pts.length : null;
      const lon = pts.length ? pts.reduce((a, p) => a + p.longitude, 0) / pts.length : null;
      return {
        pdbId: x.id,
        name: x.name,
        nameLong: x.name_long || null,
        aka: x.aka || null,
        city: x.city || null,
        country: x.country || null,
        region: regionFor(x.country, x.region_continent),
        pdbRegion: x.region_continent ?? null,
        website: x.website || null,
        urlStats: x.url_stats || null,
        operator: (x.org_id && orgById.get(x.org_id)) || null,
        netCount: x.net_count ?? null,
        latitude: lat,
        longitude: lon,
        facilities: facs.map((f) => ({ id: f.id, name: f.name ?? null, city: f.city ?? null, country: f.country ?? null, latitude: f.latitude ?? null, longitude: f.longitude ?? null })),
      };
    });
    const agg = new Map<string, { pdbIxId: number; asn: number; speedBps: number | null; ports: number; rsPeer: boolean }>();
    for (const n of raw.netixlan) {
      const key = `${n.ix_id}:${n.asn}`;
      const cur = agg.get(key) ?? { pdbIxId: n.ix_id, asn: n.asn, speedBps: null, ports: 0, rsPeer: false };
      const s = toBps(n.speed, "Mbps");
      if (s !== null && s > 0) cur.speedBps = (cur.speedBps ?? 0) + s;
      cur.ports += 1;
      cur.rsPeer = cur.rsPeer || Boolean(n.is_rs_peer);
      agg.set(key, cur);
    }
    return {
      exchanges,
      members: [...agg.values()],
      networks: raw.net.map((n) => ({ id: n.id, asn: n.asn, name: n.name ?? null, info_type: n.info_type ?? null, info_scope: n.info_scope ?? null, website: n.website ?? null })),
    };
  }

  async store(ctx: IngestContext, source: SourceDescriptor, norm: PdbNormalized): Promise<StoreResult> {
    const db = ctx.db;
    const runStart = ctx.now();
    const resolved = await resolveExchanges(
      db,
      "peeringdb",
      norm.exchanges.map((x) => ({
        externalId: String(x.pdbId),
        name: x.name,
        nameLong: x.nameLong,
        aliases: x.aka ? [x.aka] : [],
        country: x.country,
        city: x.city,
        website: x.website,
        pdbRegion: x.pdbRegion,
        allowAttributeMatch: false, // PeeringDB is the backbone: each PeeringDB IX is its own exchange
      })),
    );

    // PeeringDB is authoritative for descriptive fields.
    const updates = norm.exchanges.map((x) => ({
      id: resolved.map.get(String(x.pdbId))!,
      name: x.name,
      name_long: x.nameLong,
      operator_name: x.operator,
      country: x.country,
      city: x.city,
      region: x.region,
      website: x.website,
      url_stats: x.urlStats,
      latitude: x.latitude,
      longitude: x.longitude,
    }));
    for (const part of chunk(updates, 500)) {
      await db.query(
        `update exchanges e set name = u.name, name_long = u.name_long, operator_name = u.operator_name,
            country = u.country, city = u.city, region = coalesce(u.region, e.region), website = u.website, url_stats = u.url_stats,
            latitude = case when u.latitude is not null then u.latitude else e.latitude end,
            longitude = case when u.latitude is not null then u.longitude else e.longitude end,
            coord_source = case when u.latitude is not null then 'peeringdb_facility_centroid' else e.coord_source end,
            updated_at = now()
         from jsonb_to_recordset($1::jsonb) as u(id bigint, name text, name_long text, operator_name text, country text, city text, region text, website text, url_stats text, latitude double precision, longitude double precision)
         where e.id = u.id`,
        [JSON.stringify(part)],
      );
    }

    // Facilities.
    const locs = norm.exchanges.flatMap((x) =>
      x.facilities.map((f) => ({ exchange_id: resolved.map.get(String(x.pdbId))!, facility_pdb_id: f.id, name: f.name, city: f.city, country: f.country, latitude: f.latitude, longitude: f.longitude })),
    );
    for (const part of chunk(locs, 1000)) {
      await db.query(
        `insert into exchange_locations (exchange_id, facility_pdb_id, name, city, country, latitude, longitude)
         select * from jsonb_to_recordset($1::jsonb) as x(exchange_id bigint, facility_pdb_id int, name text, city text, country text, latitude double precision, longitude double precision)
         on conflict (exchange_id, facility_pdb_id) do update set name = excluded.name, city = excluded.city, country = excluded.country,
           latitude = excluded.latitude, longitude = excluded.longitude, last_seen_at = now()`,
        [JSON.stringify(part)],
      );
    }
    await db.query("delete from exchange_locations where last_seen_at < $1", [runStart]);

    // Networks + ASNs.
    for (const part of chunk(norm.networks, 1000)) {
      await db.query(
        `insert into networks (peeringdb_id, asn, name, info_type, info_scope, website)
         select id, asn, name, info_type, info_scope, website from jsonb_to_recordset($1::jsonb) as x(id int, asn bigint, name text, info_type text, info_scope text, website text)
         on conflict (peeringdb_id) do update set asn = excluded.asn, name = excluded.name, info_type = excluded.info_type,
           info_scope = excluded.info_scope, website = excluded.website, updated_at = now()`,
        [JSON.stringify(part)],
      );
      await db.query(
        `insert into autonomous_systems (asn, name, source)
         select distinct on (asn) asn, name, 'peeringdb' from jsonb_to_recordset($1::jsonb) as x(asn bigint, name text)
         on conflict (asn) do update set name = excluded.name, source = 'peeringdb', updated_at = now()`,
        [JSON.stringify(part.map((n) => ({ asn: n.asn, name: n.name })))],
      );
    }

    // Membership (one row per exchange/ASN) and provisioned capacity.
    const pdbToEx = (id: number) => resolved.map.get(String(id));
    const members = norm.members
      .map((m) => ({ exchange_id: pdbToEx(m.pdbIxId), asn: m.asn, port_speed_bps: m.speedBps, port_count: m.ports, is_rs_peer: m.rsPeer }))
      .filter((m) => m.exchange_id);
    for (const part of chunk(members, 1000)) {
      await db.query(
        `insert into exchange_members (exchange_id, asn, provider, port_speed_bps, port_count, is_rs_peer)
         select exchange_id, asn, 'peeringdb', port_speed_bps, port_count, is_rs_peer
         from jsonb_to_recordset($1::jsonb) as x(exchange_id bigint, asn bigint, port_speed_bps bigint, port_count int, is_rs_peer boolean)
         on conflict (exchange_id, asn, provider) do update set port_speed_bps = excluded.port_speed_bps, port_count = excluded.port_count,
           is_rs_peer = excluded.is_rs_peer, last_seen_at = now()`,
        [JSON.stringify(part)],
      );
    }
    await db.query("delete from exchange_members where provider = 'peeringdb' and last_seen_at < $1", [runStart]);

    const today = runStart.toISOString().slice(0, 10);
    const capacity = new Map<number, { sum: number; n: number; asns: Set<number> }>();
    for (const m of members) {
      const c = capacity.get(m.exchange_id!) ?? { sum: 0, n: 0, asns: new Set() };
      if (m.port_speed_bps) {
        c.sum += m.port_speed_bps;
        c.n++;
      }
      c.asns.add(m.asn);
      capacity.set(m.exchange_id!, c);
    }
    const meta: Parameters<typeof upsertMetadata>[1] = [];
    for (const x of norm.exchanges) {
      const id = pdbToEx(x.pdbId)!;
      if (x.netCount !== null) meta.push({ exchange_id: id, source_id: source.id, metric: "peeringdb_net_count", observed_on: today, value_numeric: x.netCount });
      const c = capacity.get(id);
      if (c) {
        meta.push({ exchange_id: id, source_id: source.id, metric: "peeringdb_member_asn_count", observed_on: today, value_numeric: c.asns.size });
        if (c.n > 0) meta.push({ exchange_id: id, source_id: source.id, metric: "peeringdb_provisioned_capacity_bps", observed_on: today, value_numeric: c.sum });
      }
    }
    await upsertMetadata(db, meta);

    // Source discovery: exchanges whose PeeringDB url_stats is an IXP Manager grapher endpoint.
    let discovered = 0;
    for (const x of norm.exchanges) {
      const g = grapherSourceFromUrl(x.urlStats, resolved.map.get(String(x.pdbId))!, "peeringdb.url_stats");
      if (g) {
        await upsertSource(db, g);
        discovered++;
      }
    }

    return {
      rows: norm.exchanges.length,
      details: {
        exchanges: norm.exchanges.length,
        created: resolved.created,
        members: members.length,
        networks: norm.networks.length,
        facilities: locs.length,
        grapherCandidatesFromUrlStats: discovered,
        withCoordinates: norm.exchanges.filter((x) => x.latitude !== null).length,
      },
    };
  }

  getHealth(ctx: IngestContext) {
    return providerHealth(ctx.db, this.provider);
  }
}
