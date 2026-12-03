/**
 * Ingestion CLI / worker.
 *   tsx scripts/ingest.ts --job directory|traffic|history|all [--trigger schedule]
 *   tsx scripts/ingest.ts --loop        # long-running worker: traffic every 15 min, directory+history daily
 */
import { closeDb, getDb } from "../src/lib/db";
import { migrate } from "../src/lib/migrate";
import { runJob } from "../src/lib/ingestion/runner";
import type { JobType } from "../src/lib/ingestion/runner";

// Migrations and ingestion use the direct (non-pooled) connection: they rely on session state.
process.env.GIXO_DB_CONNECTION ??= "direct";

const args = process.argv.slice(2);
const arg = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};

async function once(job: JobType, trigger: string) {
  const db = getDb();
  const s = await runJob(db, job, { trigger });
  console.log(JSON.stringify(s, null, 2));
  return s;
}

async function main() {
  const db = getDb();
  const applied = await migrate(db);
  if (applied.length) console.log(`applied migrations: ${applied.join(", ")}`);
  if (args.includes("--loop")) {
    const TRAFFIC_MS = Number(process.env.GIXO_TRAFFIC_INTERVAL_SECONDS ?? 900) * 1000;
    const DAILY_MS = 24 * 3600 * 1000;
    let lastDaily = 0;
    for (;;) {
      const t = Date.now();
      try {
        if (t - lastDaily >= DAILY_MS) {
          await once("directory", "worker");
          await once("history", "worker");
          lastDaily = t;
        }
        await once("traffic", "worker");
      } catch (e) {
        console.error("job failed", e);
      }
      await new Promise((r) => setTimeout(r, Math.max(10_000, TRAFFIC_MS - (Date.now() - t))));
    }
  }
  const job = (arg("job") ?? "traffic") as JobType;
  if (!["directory", "traffic", "history", "all"].includes(job)) throw new Error(`unknown job ${job}`);
  const s = await once(job, arg("trigger") ?? "manual");
  await closeDb();
  if (s.status === "failed") process.exit(1);
}

main().catch(async (e) => {
  console.error(e);
  await closeDb();
  process.exit(1);
});
