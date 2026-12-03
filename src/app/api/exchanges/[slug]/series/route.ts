import { NextResponse } from "next/server";
import { getDb, isDbConfigured } from "@/lib/db";
import { getSeries, rangeOf } from "@/lib/queries";
import type { Range } from "@/lib/queries";

export const dynamic = "force-dynamic";

/** GET /api/exchanges/:slug/series?source=<source id>&range=1h|24h|7d|30d|90d|1y — buckets without data are null. */
export async function GET(req: Request, ctx: { params: Promise<{ slug: string }> }) {
  if (!isDbConfigured()) return NextResponse.json({ error: "database not configured" }, { status: 503 });
  const { slug } = await ctx.params;
  const u = new URL(req.url);
  const db = getDb();
  const ex = (await db.query<{ id: number }>("select id from exchanges where slug=$1", [slug])).rows[0];
  if (!ex) return NextResponse.json({ error: "not found" }, { status: 404 });
  const source = u.searchParams.get("source");
  if (!source) return NextResponse.json({ error: "source is required" }, { status: 400 });
  const range = rangeOf(u.searchParams.get("range") ?? undefined);
  return NextResponse.json({ exchange: slug, source, range: range.id, bucketSeconds: range.bucket, unit: "bps", points: await getSeries(db, Number(ex.id), source, range.id as Range) });
}
