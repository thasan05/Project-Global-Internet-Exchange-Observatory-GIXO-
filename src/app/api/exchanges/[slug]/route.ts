import { NextResponse } from "next/server";
import { getDb, isDbConfigured } from "@/lib/db";
import { getExchange } from "@/lib/queries";

export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: { params: Promise<{ slug: string }> }) {
  if (!isDbConfigured()) return NextResponse.json({ error: "database not configured" }, { status: 503 });
  const { slug } = await ctx.params;
  const d = await getExchange(getDb(), slug);
  if (!d) return NextResponse.json({ error: "not found" }, { status: 404 });
  const cap = (d.metadata.ixf_provisioned_capacity_bps ?? d.metadata.peeringdb_provisioned_capacity_bps) as Record<string, unknown> | undefined;
  const summary = {
    exchange: d.exchange,
    memberAsns: d.members.length,
    capacityBps: cap ? Number(cap.value_numeric) : null,
    capacityMetric: cap ? cap.metric : null,
    current: d.current,
  };
  if (new URL(req.url).searchParams.get("summary")) return NextResponse.json(summary);
  return NextResponse.json({ ...summary, refs: d.refs, locations: d.locations, metadata: d.metadata, sources: d.sources, history: d.history, members: d.members });
}
