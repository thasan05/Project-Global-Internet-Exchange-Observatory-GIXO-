import { NextResponse } from "next/server";
import { getDb, isDbConfigured } from "@/lib/db";

export const dynamic = "force-dynamic";

/** Liveness + data freshness. 200 when the DB answers; `ingestion.stale` is true if no job finished in 2 hours. */
export async function GET() {
  if (!isDbConfigured()) return NextResponse.json({ ok: false, database: "not configured" }, { status: 503 });
  try {
    const r = await getDb().query<Record<string, unknown>>(
      `select (select max(finished_at) from ingestion_jobs where status in ('succeeded','partial')) as last_job,
              (select max(ts) from traffic_measurements where measurement_type <> 'periodic_snapshot') as newest_sample,
              (select count(*)::int from exchanges_now where status = 'LIVE') as live`,
    );
    const row = r.rows[0];
    const last = row.last_job ? new Date(row.last_job as string) : null;
    return NextResponse.json({
      ok: true,
      database: "connected",
      ingestion: { lastJobFinishedAt: last, stale: !last || Date.now() - last.getTime() > 2 * 3600_000 },
      newestSample: row.newest_sample,
      liveExchanges: row.live,
    });
  } catch (e) {
    return NextResponse.json({ ok: false, database: "error", error: (e as Error).message }, { status: 503 });
  }
}
