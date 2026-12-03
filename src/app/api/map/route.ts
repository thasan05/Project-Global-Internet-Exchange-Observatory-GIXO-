import { NextResponse } from "next/server";
import { getDb, isDbConfigured } from "@/lib/db";
import { getMapPoints } from "@/lib/queries";
export const dynamic = "force-dynamic";
export async function GET() {
  if (!isDbConfigured()) return NextResponse.json({ error: "database not configured" }, { status: 503 });
  return NextResponse.json(await getMapPoints(getDb()));
}
