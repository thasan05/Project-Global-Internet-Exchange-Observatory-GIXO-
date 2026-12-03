import { getDb, isDbConfigured } from "@/lib/db";
import { toCsv } from "@/lib/csv";
import { getDailyAggregatesCsvRows, getRanking, getRegions, getSources, listExchanges } from "@/lib/queries";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: Request) {
  if (!isDbConfigured()) return new Response("database not configured\n", { status: 503 });
  const dataset = new URL(req.url).searchParams.get("dataset") ?? "";
  const db = getDb();
  let rows: Record<string, unknown>[];
  switch (dataset) {
    case "exchanges": {
      const all: Record<string, unknown>[] = [];
      for (let offset = 0; ; offset += 500) {
        const page = await listExchanges(db, { limit: 500, offset });
        all.push(...page.rows.map((r) => ({ ...r })));
        if (page.rows.length < 500) break;
      }
      rows = all;
      break;
    }
    case "ranking":
      rows = (await getRanking(db, 1000)).map((r) => ({ ...r }));
      break;
    case "regions":
      rows = (await getRegions(db)).map((r) => ({ ...r }));
      break;
    case "daily":
      rows = await getDailyAggregatesCsvRows(db);
      break;
    case "sources":
      rows = (await getSources(db)).map(({ endpoint, ...r }) => ({ ...r, endpoint }));
      break;
    case "availability":
      rows = (await db.query<Record<string, unknown>>("select day, region, status, count from availability_snapshots order by day, region, status")).rows;
      break;
    default:
      return new Response("unknown dataset; use exchanges, ranking, regions, daily, sources or availability\n", { status: 400 });
  }
  const stamp = new Date().toISOString().slice(0, 10);
  const header = `# GIXO export "${dataset}" generated ${new Date().toISOString()} — rates in bits per second, timestamps UTC. Sources: PeeringDB, Euro-IX IXPDB, PCH (CC BY-NC-SA 3.0), IX-F exports, IXP Manager installations, DE-CIX.\n`;
  return new Response(header + toCsv(rows), {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="gixo-${dataset}-${stamp}.csv"`, "cache-control": "no-store" },
  });
}
