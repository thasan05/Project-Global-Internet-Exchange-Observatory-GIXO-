import type { Db } from "../db";
import { DecixAdapter, discoverDecix } from "./adapters/decix";
import { GrapherAdapter } from "./adapters/grapher";
import { IsocPulseAdapter } from "./adapters/isocPulse";
import { IxfAdapter } from "./adapters/ixf";
import { IxpdbAdapter } from "./adapters/ixpdb";
import { PchAdapter } from "./adapters/pch";
import { PeeringDbAdapter } from "./adapters/peeringdb";
import { computeAggregates, pruneFineSamples, refreshExchangeStatus } from "./aggregate";
import { HttpClient } from "./http";
import { runAdapter } from "./pipeline";
import type { SourceRunResult } from "./pipeline";
import { finishJob, startJob, writeLog } from "./store";
import type { IngestContext, SourceAdapter } from "./types";

export type JobType = "directory" | "traffic" | "history" | "all";

/** Registry of every adapter. New providers are added here (see docs/ARCHITECTURE.md#adding-a-source). */
export function adaptersFor(job: Exclude<JobType, "all">, env: Record<string, string | undefined>): { adapter: SourceAdapter; concurrency: number }[] {
  const ixfLimit = env.GIXO_IXF_LIMIT ? Number(env.GIXO_IXF_LIMIT) : null;
  switch (job) {
    case "directory":
      return [
        { adapter: new PeeringDbAdapter(), concurrency: 1 },
        { adapter: new IxpdbAdapter(), concurrency: 1 },
        { adapter: new PchAdapter(), concurrency: 1 },
        { adapter: new IxfAdapter(ixfLimit), concurrency: 6 },
        { adapter: new IsocPulseAdapter(), concurrency: 1 },
      ];
    case "traffic":
      return [
        { adapter: new GrapherAdapter("day"), concurrency: 8 },
        { adapter: new DecixAdapter("2days"), concurrency: 3 },
      ];
    case "history":
      return [
        { adapter: new GrapherAdapter("week"), concurrency: 6 },
        { adapter: new GrapherAdapter("month"), concurrency: 6 },
        { adapter: new GrapherAdapter("year"), concurrency: 6 },
        { adapter: new DecixAdapter("1month"), concurrency: 2 },
        { adapter: new DecixAdapter("1year"), concurrency: 2 },
      ];
  }
}

export interface JobSummary {
  jobId: number;
  job: JobType;
  status: "succeeded" | "partial" | "failed";
  sources: { ok: number; failed: number; skipped: number };
  rows: number;
  statusCounts?: Record<string, number>;
  aggregates?: { daily: number; monthly: number };
  pruned?: number;
  requests: number;
  failures: { sourceId: string; error?: string }[];
  durationMs: number;
}

export async function runJob(db: Db, job: JobType, opts: { trigger?: string; env?: Record<string, string | undefined>; now?: () => Date; http?: HttpClient } = {}): Promise<JobSummary> {
  const env = opts.env ?? process.env;
  const now = opts.now ?? (() => new Date());
  const http = opts.http ?? new HttpClient({ hostSpacingMs: { "www.peeringdb.com": 3500, "www.de-cix.net": 500 } });
  const started = Date.now();
  const jobId = await startJob(db, job, opts.trigger ?? "manual");
  const ctx: IngestContext = {
    db,
    http,
    jobId,
    now,
    env,
    log: (level, message, extra) => writeLog(db, jobId, level, message, extra),
  };
  const results: SourceRunResult[] = [];
  const summary: Partial<JobSummary> = {};
  try {
    const phases: Exclude<JobType, "all">[] = job === "all" ? ["directory", "traffic", "history"] : [job];
    for (const phase of phases) {
      for (const { adapter, concurrency } of adaptersFor(phase, env)) {
        results.push(...(await runAdapter(ctx, adapter, concurrency)));
        // DE-CIX locations are discovered after PeeringDB/IXPDB have created exchanges to link to.
        if (phase === "directory" && adapter.provider === "pch") await discoverDecix(ctx);
      }
    }
    summary.statusCounts = await refreshExchangeStatus(db, now());
    const since = new Date(now().getTime() - (job === "traffic" ? 2 : 400) * 86400_000).toISOString().slice(0, 10);
    if (job !== "directory") summary.aggregates = await computeAggregates(db, since);
    if (job === "history" || job === "all") summary.pruned = await pruneFineSamples(db, Number(env.GIXO_FINE_RETENTION_DAYS ?? 35));
  } catch (e) {
    await writeLog(db, jobId, "error", `job aborted: ${(e as Error).message}`);
    await finishJob(db, jobId, "failed", { results: results.length }, (e as Error).message);
    throw e;
  }
  const ok = results.filter((r) => r.status === "ok").length;
  const failed = results.filter((r) => r.status === "failed").length;
  const skipped = results.filter((r) => r.status === "skipped").length;
  const status = failed === 0 ? "succeeded" : ok > 0 ? "partial" : "failed";
  const out: JobSummary = {
    jobId,
    job,
    status,
    sources: { ok, failed, skipped },
    rows: results.reduce((a, r) => a + r.rows, 0),
    requests: http.requestCount,
    failures: results.filter((r) => r.status === "failed").map((r) => ({ sourceId: r.sourceId, error: r.error })),
    durationMs: Date.now() - started,
    ...summary,
  };
  await finishJob(db, jobId, status, out);
  return out;
}

/** The adapter that handles one stored source, for on-demand Test / Refresh from the UI. Directory sources run only in the worker. */
export function adapterForSource(provider: string, kind: string): SourceAdapter | null {
  if (kind === "directory") return null;
  switch (provider) {
    case "ixp_manager":
      return new GrapherAdapter("day");
    case "decix":
      return new DecixAdapter("2days");
    case "ixf":
      return new IxfAdapter();
    case "isoc_pulse":
      return new IsocPulseAdapter();
    default:
      return null;
  }
}
