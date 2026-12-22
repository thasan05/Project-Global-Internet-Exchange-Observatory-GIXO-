import { NextResponse } from "next/server";
import { getDb, isDbConfigured } from "@/lib/db";
import { getDraft, reviewDraft } from "@/lib/reports/weekly";

export const dynamic = "force-dynamic";

/**
 * POST { id, action: "preview" | "approve" | "reject", revision } with `Authorization: Bearer <GIXO_ADMIN_TOKEN>`.
 * preview → the AI-worded draft and the sentences the checks replaced; nothing changes
 * approve → show that wording on the report page; reject → keep (or go back to) the template wording
 */
export async function POST(req: Request) {
  if (!isDbConfigured()) return NextResponse.json({ error: "database not configured" }, { status: 503 });
  const token = process.env.GIXO_ADMIN_TOKEN;
  if (!token) return NextResponse.json({ error: "Report review is disabled on this deployment (GIXO_ADMIN_TOKEN is not set)." }, { status: 403 });
  if (req.headers.get("authorization") !== `Bearer ${token}`) return NextResponse.json({ error: "Admin token missing or incorrect." }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { id?: unknown; action?: unknown; revision?: unknown } | null;
  const { id, action, revision } = body ?? {};
  if (!Number.isSafeInteger(id) || !["preview", "approve", "reject"].includes(String(action))) return NextResponse.json({ error: "Provide id and action (preview, approve or reject)." }, { status: 400 });

  const db = getDb();
  if (action === "preview") {
    const draft = await getDraft(db, id as number);
    return draft ? NextResponse.json(draft) : NextResponse.json({ error: "This report has no AI wording." }, { status: 404 });
  }
  if (!Number.isSafeInteger(revision)) return NextResponse.json({ error: "Provide the revision you reviewed." }, { status: 400 });
  const decision = action === "approve" ? "approved" : "rejected";
  const done = await reviewDraft(db, id as number, revision as number, decision);
  return done ? NextResponse.json({ status: decision }) : NextResponse.json({ error: "Nothing changed: the report was generated again since you read it, or it already has this status." }, { status: 409 });
}
