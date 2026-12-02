/**
 * Entity resolution: map provider records onto canonical exchanges.
 *
 * Merge rules, strictest first (see docs/METHODOLOGY.md#normalization):
 *  1. an existing (provider, external_id) reference
 *  2. a PeeringDB id carried by the record (IXPDB providers, IX-F exports)
 *  3. exact normalised name (or alias) + same country + same city — only when exactly one exchange qualifies
 *  4. same website host + same country + same city — only when exactly one exchange qualifies
 * Otherwise a new canonical exchange is created. Similar names alone never merge records.
 */
import type { Db } from "../db";
import { regionFor } from "../geo/countries";
import { hostOf, normalizeCity, normalizeName, slugify } from "./names";
import { chunk } from "./store";

export interface ProviderExchangeRecord {
  externalId: string;
  name: string;
  nameLong?: string | null;
  aliases?: string[];
  country: string | null;
  city: string | null;
  website?: string | null;
  peeringdbId?: number | null;
  pdbRegion?: string | null;
  allowAttributeMatch: boolean;
  raw?: unknown;
}

interface IndexedExchange {
  id: number;
  country: string | null;
  city: string;
  host: string | null;
  names: Set<string>;
}

export interface ResolveOutcome {
  map: Map<string, number>;
  created: number;
  matched: Record<string, number>;
  ambiguous: string[];
}

async function loadIndex(db: Db): Promise<{ exchanges: IndexedExchange[]; refs: Map<string, number> }> {
  const ex = await db.query<{ id: number; country: string | null; city: string | null; website: string | null; name: string; names: string[] | null }>(
    `select e.id, e.country, e.city, e.website, e.name,
            array_remove(array_agg(a.normalized), null) as names
     from exchanges e left join exchange_aliases a on a.exchange_id = e.id
     group by e.id`,
  );
  const refs = await db.query<{ provider: string; external_id: string; exchange_id: number }>(
    "select provider, external_id, exchange_id from exchange_source_refs",
  );
  return {
    exchanges: ex.rows.map((r) => ({
      id: Number(r.id),
      country: r.country,
      city: normalizeCity(r.city),
      host: hostOf(r.website),
      names: new Set([normalizeName(r.name), ...(r.names ?? [])].filter(Boolean)),
    })),
    refs: new Map(refs.rows.map((r) => [`${r.provider}:${r.external_id}`, Number(r.exchange_id)])),
  };
}

export function findAttributeMatch(
  rec: Pick<ProviderExchangeRecord, "name" | "nameLong" | "aliases" | "country" | "city" | "website">,
  exchanges: IndexedExchange[],
): { id: number | null; method: string | null; ambiguous: boolean } {
  if (!rec.country || !rec.city) return { id: null, method: null, ambiguous: false };
  const city = normalizeCity(rec.city);
  const sameLocation = exchanges.filter((e) => e.country === rec.country && e.city === city);
  const recNames = [rec.name, rec.nameLong, ...(rec.aliases ?? [])].map(normalizeName).filter(Boolean);
  const byName = sameLocation.filter((e) => recNames.some((n) => e.names.has(n)));
  if (byName.length === 1) return { id: byName[0].id, method: "name_country_city", ambiguous: false };
  if (byName.length > 1) return { id: null, method: null, ambiguous: true };
  const host = hostOf(rec.website);
  if (host) {
    const byHost = sameLocation.filter((e) => e.host === host);
    if (byHost.length === 1) return { id: byHost[0].id, method: "website_country_city", ambiguous: false };
    if (byHost.length > 1) return { id: null, method: null, ambiguous: true };
  }
  return { id: null, method: null, ambiguous: false };
}

export async function resolveExchanges(db: Db, provider: string, records: ProviderExchangeRecord[]): Promise<ResolveOutcome> {
  const { exchanges, refs } = await loadIndex(db);
  const map = new Map<string, number>();
  const matched: Record<string, number> = {};
  const ambiguous: string[] = [];
  const newRefs: { exchange_id: number; provider: string; external_id: string; match_method: string; raw: unknown }[] = [];
  const toCreate: ProviderExchangeRecord[] = [];

  for (const rec of records) {
    const own = refs.get(`${provider}:${rec.externalId}`);
    if (own) {
      map.set(rec.externalId, own);
      matched.existing_ref = (matched.existing_ref ?? 0) + 1;
      continue;
    }
    let id: number | null = null;
    let method: string | null = null;
    if (rec.peeringdbId) {
      const viaPdb = refs.get(`peeringdb:${rec.peeringdbId}`);
      if (viaPdb) {
        id = viaPdb;
        method = "peeringdb_id";
      }
    }
    if (!id && rec.allowAttributeMatch) {
      const m = findAttributeMatch(rec, exchanges);
      if (m.ambiguous) ambiguous.push(`${provider}:${rec.externalId} ${rec.name}`);
      if (m.id) {
        id = m.id;
        method = m.method;
      }
    }
    if (id && method) {
      map.set(rec.externalId, id);
      matched[method] = (matched[method] ?? 0) + 1;
      newRefs.push({ exchange_id: id, provider, external_id: rec.externalId, match_method: method, raw: rec.raw ?? null });
      refs.set(`${provider}:${rec.externalId}`, id);
    } else {
      toCreate.push(rec);
    }
  }

  // Create new canonical exchanges in bulk.
  for (const part of chunk(toCreate, 500)) {
    const payload = part.map((r) => ({
      slug: slugify(r.name, `${provider}-${r.externalId}`),
      name: r.name,
      name_long: r.nameLong ?? null,
      country: r.country,
      city: r.city,
      region: regionFor(r.country, r.pdbRegion),
      website: r.website ?? null,
      primary_source: provider,
    }));
    const ins = await db.query<{ id: number; slug: string }>(
      `insert into exchanges (slug, name, name_long, country, city, region, website, primary_source)
       select slug, name, name_long, country, city, region, website, primary_source
       from jsonb_to_recordset($1::jsonb) as x(slug text, name text, name_long text, country text, city text, region text, website text, primary_source text)
       on conflict (slug) do update set updated_at = now()
       returning id, slug`,
      [JSON.stringify(payload)],
    );
    const bySlug = new Map(ins.rows.map((r) => [r.slug, Number(r.id)]));
    part.forEach((r, i) => {
      const id = bySlug.get(payload[i].slug)!;
      map.set(r.externalId, id);
      newRefs.push({ exchange_id: id, provider, external_id: r.externalId, match_method: "origin", raw: r.raw ?? null });
    });
  }
  const created = toCreate.length;

  for (const part of chunk(newRefs, 1000)) {
    await db.query(
      `insert into exchange_source_refs (exchange_id, provider, external_id, match_method, raw)
       select exchange_id, provider, external_id, match_method, raw
       from jsonb_to_recordset($1::jsonb) as x(exchange_id bigint, provider text, external_id text, match_method text, raw jsonb)
       on conflict (provider, external_id) do update set last_seen_at = now()`,
      [JSON.stringify(part)],
    );
  }
  // Touch last_seen for everything we saw again.
  const seen = records.map((r) => r.externalId);
  for (const part of chunk(seen, 2000)) {
    await db.query("update exchange_source_refs set last_seen_at = now() where provider = $1 and external_id = any($2::text[])", [provider, part]);
  }

  // Aliases for future strict matching.
  const aliasRows: { exchange_id: number; alias: string; normalized: string; provider: string }[] = [];
  for (const r of records) {
    const id = map.get(r.externalId);
    if (!id) continue;
    for (const a of new Set([r.name, r.nameLong, ...(r.aliases ?? [])].filter((x): x is string => Boolean(x && x.trim())))) {
      const n = normalizeName(a);
      if (n) aliasRows.push({ exchange_id: id, alias: a, normalized: n, provider });
    }
  }
  for (const part of chunk(aliasRows, 1000)) {
    await db.query(
      `insert into exchange_aliases (exchange_id, alias, normalized, provider)
       select distinct on (exchange_id, normalized, provider) exchange_id, alias, normalized, provider
       from jsonb_to_recordset($1::jsonb) as x(exchange_id bigint, alias text, normalized text, provider text)
       on conflict do nothing`,
      [JSON.stringify(part)],
    );
  }
  return { map, created, matched, ambiguous };
}
