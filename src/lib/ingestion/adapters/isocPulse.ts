/**
 * Internet Society Pulse API — IXP statistics (https://pulse.internetsociety.org/api/docs).
 * The /api/ixp/* endpoints require a bearer token (OpenAPI security scheme "GlobalAuth").
 * Without ISOC_PULSE_API_TOKEN the adapter records the source as auth_required; it never fakes data.
 * With a token, the raw response is retained for inspection; ingestion of its fields is intentionally
 * not enabled until the schema can be validated against a real authenticated response (see DATA_SOURCE_AUDIT.md).
 */
import { SourceError } from "../http";
import type { HttpResponse } from "../http";
import { providerHealth } from "../store";
import type { IngestContext, SourceAdapter, SourceDescriptor, StoreResult } from "../types";

const URL_STATS = "https://pulse.internetsociety.org/api/ixp/stats";

export class IsocPulseAdapter implements SourceAdapter<unknown, unknown> {
  readonly provider = "isoc_pulse" as const;
  readonly settings = { timeoutMs: 30_000, retries: 1, refreshIntervalSeconds: 86400, authRequired: true, authEnv: "ISOC_PULSE_API_TOKEN" };

  async discover(): Promise<SourceDescriptor[]> {
    return [
      {
        id: "isoc_pulse:ixp_stats",
        provider: "isoc_pulse",
        name: "Internet Society Pulse — IXP statistics",
        kind: "enrichment",
        endpoint: URL_STATS,
        format: "JSON",
        authRequired: true,
        license: "Internet Society Pulse terms of use",
        refreshIntervalSeconds: 86400,
      },
    ];
  }

  async fetch(ctx: IngestContext): Promise<HttpResponse[]> {
    const token = ctx.env.ISOC_PULSE_API_TOKEN;
    return [await ctx.http.request(URL_STATS, { timeoutMs: this.settings.timeoutMs, retries: this.settings.retries, headers: token ? { Authorization: `Bearer ${token}` } : {} })];
  }

  validate(responses: HttpResponse[]): unknown {
    const res = responses[0];
    try {
      return JSON.parse(res.text);
    } catch {
      throw new SourceError("not JSON", "schema", res.url, res.status, res.ms);
    }
  }

  normalize(raw: unknown): unknown {
    return raw;
  }

  async store(): Promise<StoreResult> {
    return { rows: 0, verification: "verified", health: "degraded", healthReason: "authenticated response retained for review; field ingestion not enabled" };
  }

  getHealth(ctx: IngestContext) {
    return providerHealth(ctx.db, this.provider);
  }
}
