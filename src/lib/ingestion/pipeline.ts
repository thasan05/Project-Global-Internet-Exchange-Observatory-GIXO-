import { SourceError, circuitAfter, circuitDecision } from "./http";
import type { HttpResponse } from "./http";
import { getSource, recordFailure, recordSuccess, saveRawResponse, upsertSource } from "./store";
import type { Health, IngestContext, SourceAdapter, SourceDescriptor, Verification } from "./types";

export interface SourceRunResult {
  sourceId: string;
  status: "ok" | "failed" | "skipped";
  rows: number;
  error?: string;
  ms?: number;
}

/** Map a failure to verification/health states. 401 = credentials needed; 403 = access restricted. */
export function classifyFailure(e: unknown): { verification: Verification; health: Health; status: number | null; message: string; ms: number | null } {
  if (e instanceof SourceError) {
    if (e.kind === "http" && e.status === 401)
      return { verification: "auth_required", health: "restricted", status: 401, message: "HTTP 401: credentials required", ms: e.ms };
    if (e.kind === "http" && e.status === 403)
      return { verification: "restricted", health: "restricted", status: 403, message: "HTTP 403: access forbidden", ms: e.ms };
    if (e.kind === "schema") return { verification: "unavailable", health: "failing", status: e.status, message: `schema validation failed: ${e.message}`, ms: e.ms };
    return { verification: "unavailable", health: "failing", status: e.status, message: `${e.kind}: ${e.message}`, ms: e.ms };
  }
  return { verification: "unavailable", health: "failing", status: null, message: `internal error: ${(e as Error)?.message ?? String(e)}`, ms: null };
}

/** Run one source end-to-end. Never throws: every outcome is persisted to data_sources + ingestion_logs. */
export async function runSource<R, N>(ctx: IngestContext, adapter: SourceAdapter<R, N>, desc: SourceDescriptor): Promise<SourceRunResult> {
  await upsertSource(ctx.db, desc);
  const row = await getSource(ctx.db, desc.id);
  if (!row) return { sourceId: desc.id, status: "skipped", rows: 0, error: "source row missing" };
  const now = ctx.now();
  const decision = circuitDecision(row, now);
  if (!decision.attempt) {
    await ctx.log("warn", `circuit open; skipping until cooldown elapses`, { sourceId: desc.id });
    return { sourceId: desc.id, status: "skipped", rows: 0, error: "circuit open" };
  }

  let responses: HttpResponse[] = [];
  const started = Date.now();
  try {
    responses = await adapter.fetch(ctx, desc);
    if (responses[0]) await saveRawResponse(ctx.db, desc.id, responses[0]);
    const raw = adapter.validate(responses, desc);
    const norm = adapter.normalize(raw, desc, ctx);
    const result = await adapter.store(ctx, desc, norm);
    const primary = responses[0];
    const ms = responses.reduce((a, r) => a + r.ms, 0);
    await recordSuccess(ctx.db, desc.id, {
      at: now,
      httpStatus: primary?.status ?? null,
      ms: primary?.ms ?? null,
      latestObservationAt: result.latestObservationAt ?? null,
      health: result.health,
      healthReason: result.healthReason,
      verification: result.verification,
    });
    await ctx.log(result.health && result.health !== "healthy" ? "warn" : "info", `ok: ${result.rows} rows${result.healthReason ? ` (${result.healthReason})` : ""}`, {
      sourceId: desc.id,
      httpStatus: primary?.status ?? null,
      durationMs: ms,
      details: { requests: responses.length, bytes: responses.reduce((a, r) => a + r.bytes, 0), ...result.details },
    });
    return { sourceId: desc.id, status: "ok", rows: result.rows, ms: Date.now() - started };
  } catch (e) {
    const f = classifyFailure(e);
    if (e instanceof SourceError && e.response && !responses.length) await saveRawResponse(ctx.db, desc.id, e.response).catch(() => undefined);
    const circuit = circuitAfter(row, false);
    await recordFailure(ctx.db, desc.id, {
      at: now,
      httpStatus: f.status ?? responses[0]?.status ?? null,
      ms: f.ms ?? responses[0]?.ms ?? null,
      error: f.message,
      circuit,
      verification: f.verification,
      health: f.health,
    });
    await ctx.log("error", f.message, { sourceId: desc.id, httpStatus: f.status, durationMs: f.ms, details: { circuit } });
    return { sourceId: desc.id, status: "failed", rows: 0, error: f.message, ms: Date.now() - started };
  }
}

/** Run tasks with bounded concurrency. */
export async function pool<T, R>(items: T[], concurrency: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx]);
    }
  });
  await Promise.all(workers);
  return out;
}

/** Discover then run every source of an adapter. */
export async function runAdapter<R, N>(ctx: IngestContext, adapter: SourceAdapter<R, N>, concurrency = 4): Promise<SourceRunResult[]> {
  let sources: SourceDescriptor[];
  try {
    sources = await adapter.discover(ctx);
  } catch (e) {
    await ctx.log("error", `${adapter.provider}: discovery failed: ${(e as Error).message}`);
    return [];
  }
  return pool(sources, concurrency, (s) => runSource(ctx, adapter, s));
}
