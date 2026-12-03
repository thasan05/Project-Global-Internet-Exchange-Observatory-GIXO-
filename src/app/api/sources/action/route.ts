import { NextResponse } from "next/server";
import { getDb, isDbConfigured } from "@/lib/db";
import { HttpClient } from "@/lib/ingestion/http";
import { runSource } from "@/lib/ingestion/pipeline";
import { adapterForSource } from "@/lib/ingestion/runner";
import { getSource, writeLog } from "@/lib/ingestion/store";
import type { IngestContext } from "@/lib/ingestion/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const lastRun = new Map<string, number>();

/**
 * POST { id, action: "test" | "refresh" } with `Authorization: Bearer <GIXO_ADMIN_TOKEN>`.
 * test    → fetch + validate + normalise, nothing stored
 * refresh → full run (fetch → store), recorded in source health and ingestion logs
 */
export async function POST(req: Request) {
  if (!isDbConfigured()) return NextResponse.json({ error: "database not configured" }, { status: 503 });
  const token = process.env.GIXO_ADMIN_TOKEN;
  if (!token) return NextResponse.json({ error: "Source actions are disabled on this deployment (GIXO_ADMIN_TOKEN is not set)." }, { status: 403 });
  if (req.headers.get("authorization") !== `Bearer ${token}`) return NextResponse.json({ error: "Admin token missing or incorrect." }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { id?: string; action?: string };
  if (!body.id || !["test", "refresh"].includes(body.action ?? "")) return NextResponse.json({ error: "Provide id and action (test or refresh)." }, { status: 400 });
  const prev = lastRun.get(body.id) ?? 0;
  if (Date.now() - prev < 60_000) return NextResponse.json({ error: "This source was run less than a minute ago. Try again shortly." }, { status: 429 });
  lastRun.set(body.id, Date.now());

  const db = getDb();
  const source = await getSource(db, body.id);
  if (!source) return NextResponse.json({ error: "Unknown source." }, { status: 404 });
  const adapter = adapterForSource(source.provider, source.kind);
  if (!adapter) return NextResponse.json({ error: "Directory sources are refreshed only by the scheduled worker (they take minutes)." }, { status: 422 });
  const ctx: IngestContext = {
    db,
    http: new HttpClient(),
    jobId: null,
    now: () => new Date(),
    env: process.env,
    log: (level, message, extra) => writeLog(db, null, level, `[manual ${body.action}] ${message}`, extra),
  };
  if (body.action === "refresh") {
    const r = await runSource(ctx, adapter, source);
    return NextResponse.json({ action: "refresh", ...r });
  }
  const started = Date.now();
  try {
    const responses = await adapter.fetch(ctx, source);
    const raw = adapter.validate(responses, source);
    const norm = adapter.normalize(raw, source, ctx) as { rows?: unknown[]; members?: unknown[] } | unknown[];
    const n = Array.isArray(norm) ? norm.length : (norm as { rows?: unknown[] }).rows?.length ?? (norm as { members?: unknown[] }).members?.length ?? null;
    return NextResponse.json({ action: "test", ok: true, httpStatus: responses[0]?.status, bytes: responses[0]?.bytes, ms: Date.now() - started, records: n });
  } catch (e) {
    return NextResponse.json({ action: "test", ok: false, error: (e as Error).message, ms: Date.now() - started });
  }
}
