/**
 * Euro-IX IXPDB — IXP directory and, crucially, the registry of each IXP's IX-F member export URL
 * and public traffic API URL. https://api.ixpdb.net/docs/
 * IXPDB does not host traffic values itself; it links to them.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { countryCode } from "../../geo/countries";
import { SourceError } from "../http";
import type { HttpResponse } from "../http";
import { resolveExchanges } from "../resolve";
import { providerHealth, upsertMetadata, upsertSource } from "../store";
import type { IngestContext, SourceAdapter, SourceDescriptor, StoreResult } from "../types";
import { grapherSourceFromUrl } from "./grapher";

const BASE = "https://api.ixpdb.net/v1";

const Provider = z.object({
  id: z.number(),
  pdb_id: z.number().nullable().optional(),
  name: z.string(),
  city: z.string().nullable().optional(),
  country: z.string().nullable().optional(),
  apis: z.object({ ixfexport: z.string().nullable().optional(), traffic: z.string().nullable().optional() }).partial().nullable().optional(),
  participant_count: z.number().nullable().optional(),
  location_count: z.number().nullable().optional(),
  manrs: z.boolean().nullable().optional(),
  website: z.string().nullable().optional(),
  updated: z.string().nullable().optional(),
});
const Traffic = z.object({ ixp: z.number(), url: z.string() });

export type IxpdbRaw = { providers: z.infer<typeof Provider>[]; traffic: z.infer<typeof Traffic>[] };

export function ixfSourceId(url: string): string {
  return `ixf:${createHash("sha1").update(url.trim()).digest("hex").slice(0, 12)}`;
}

function parseArray<T>(res: HttpResponse, schema: z.ZodType<T>, label: string): T[] {
  let body: unknown;
  try {
    body = JSON.parse(res.text);
  } catch {
    throw new SourceError(`${label}: not JSON`, "schema", res.url, res.status, res.ms);
  }
  if (!Array.isArray(body)) throw new SourceError(`${label}: expected an array`, "schema", res.url, res.status, res.ms);
  const ok = body.map((b) => schema.safeParse(b)).filter((p) => p.success).map((p) => p.data as T);
  if (body.length && ok.length < body.length * 0.95) throw new SourceError(`${label}: ${body.length - ok.length} records failed validation`, "schema", res.url, res.status, res.ms);
  return ok;
}

export class IxpdbAdapter implements SourceAdapter<IxpdbRaw, IxpdbRaw> {
  readonly provider = "ixpdb" as const;
  readonly settings = { timeoutMs: 60_000, retries: 2, refreshIntervalSeconds: 86400, authRequired: false };

  async discover(): Promise<SourceDescriptor[]> {
    return [
      {
        id: "ixpdb:directory",
        provider: "ixpdb",
        name: "Euro-IX IXPDB provider list + traffic API registry",
        kind: "directory",
        endpoint: `${BASE}/provider/list ; ${BASE}/traffic/list`,
        format: "JSON",
        license: "Euro-IX IXPDB terms (https://ixpdb.euro-ix.net)",
        refreshIntervalSeconds: 86400,
      },
    ];
  }

  async fetch(ctx: IngestContext): Promise<HttpResponse[]> {
    const o = { timeoutMs: this.settings.timeoutMs, retries: this.settings.retries };
    return [await ctx.http.request(`${BASE}/provider/list`, o), await ctx.http.request(`${BASE}/traffic/list`, o)];
  }

  validate(responses: HttpResponse[]): IxpdbRaw {
    return { providers: parseArray(responses[0], Provider, "provider/list"), traffic: parseArray(responses[1], Traffic, "traffic/list") };
  }

  normalize(raw: IxpdbRaw): IxpdbRaw {
    // IXPDB returns zeroed records for unknown ids; drop empties.
    return { providers: raw.providers.filter((p) => p.id > 0 && p.name.trim()), traffic: raw.traffic.filter((t) => t.url.trim()) };
  }

  async store(ctx: IngestContext, source: SourceDescriptor, norm: IxpdbRaw): Promise<StoreResult> {
    const resolved = await resolveExchanges(
      ctx.db,
      "ixpdb",
      norm.providers.map((p) => ({
        externalId: String(p.id),
        name: p.name,
        country: countryCode(p.country ?? null),
        city: p.city ?? null,
        website: p.website ?? null,
        peeringdbId: p.pdb_id || null,
        allowAttributeMatch: true,
      })),
    );
    const today = ctx.now().toISOString().slice(0, 10);
    // Several IXPDB providers can resolve to one canonical exchange (the recorded list has five
    // PeeringDB ids claimed by two providers each). Merge them per exchange: the larger reported
    // participant count, and MANRS true if any of the records says so.
    const perExchange = new Map<number, { participants: number | null; manrs: boolean | null }>();
    for (const p of norm.providers) {
      const id = resolved.map.get(String(p.id))!;
      const cur = perExchange.get(id) ?? { participants: null, manrs: null };
      if (typeof p.participant_count === "number") cur.participants = Math.max(cur.participants ?? 0, p.participant_count);
      if (typeof p.manrs === "boolean") cur.manrs = (cur.manrs ?? false) || p.manrs;
      perExchange.set(id, cur);
    }
    const meta: Parameters<typeof upsertMetadata>[1] = [];
    for (const [id, v] of perExchange) {
      if (v.participants !== null) meta.push({ exchange_id: id, source_id: source.id, metric: "ixpdb_participant_count", observed_on: today, value_numeric: v.participants });
      if (v.manrs !== null) meta.push({ exchange_id: id, source_id: source.id, metric: "manrs_participant", observed_on: today, value_text: String(v.manrs) });
    }
    await upsertMetadata(ctx.db, meta);

    // Register IX-F member export sources. Several IXPs can share one export URL.
    const ixfByUrl = new Map<string, number[]>();
    for (const p of norm.providers) {
      const url = p.apis?.ixfexport?.trim();
      if (!url || !/^https?:\/\//.test(url)) continue;
      const arr = ixfByUrl.get(url) ?? [];
      arr.push(resolved.map.get(String(p.id))!);
      ixfByUrl.set(url, arr);
    }
    for (const [url, exIds] of ixfByUrl) {
      await upsertSource(ctx.db, {
        id: ixfSourceId(url),
        provider: "ixf",
        name: `IX-F member export — ${new URL(url).host}`,
        kind: "membership",
        endpoint: url,
        format: "JSON (IX-F Member Export schema)",
        license: "Published by the exchange operator",
        refreshIntervalSeconds: 86400,
        exchangeId: exIds.length === 1 ? exIds[0] : null,
        discoveredVia: "ixpdb.apis.ixfexport",
        config: { exchangeIds: [...new Set(exIds)] },
      });
    }

    // Register traffic APIs. The traffic list's `ixp` id is not the provider id, so link by URL.
    const providerByTrafficUrl = new Map<string, number>();
    for (const p of norm.providers) if (p.apis?.traffic) providerByTrafficUrl.set(p.apis.traffic.trim(), p.id);
    let grapher = 0;
    let unsupported = 0;
    let unlinked = 0;
    for (const t of norm.traffic) {
      const pid = providerByTrafficUrl.get(t.url.trim());
      const exId = pid ? resolved.map.get(String(pid)) ?? null : null;
      if (!exId) unlinked++;
      const g = grapherSourceFromUrl(t.url, exId, "ixpdb.traffic_list");
      if (g) {
        g.config = { ...g.config, ixpdbTrafficIxp: t.ixp };
        await upsertSource(ctx.db, g);
        grapher++;
      } else {
        unsupported++;
        await ctx.log("warn", `traffic URL not in a supported format: ${t.url}`, { sourceId: source.id });
      }
    }
    return {
      rows: norm.providers.length,
      details: {
        providers: norm.providers.length,
        created: resolved.created,
        matched: resolved.matched,
        ambiguous: resolved.ambiguous.length,
        ixfExportUrls: ixfByUrl.size,
        trafficApis: norm.traffic.length,
        grapherSources: grapher,
        unsupportedTrafficFormats: unsupported,
        unlinkedTrafficApis: unlinked,
      },
    };
  }

  getHealth(ctx: IngestContext) {
    return providerHealth(ctx.db, this.provider);
  }
}
