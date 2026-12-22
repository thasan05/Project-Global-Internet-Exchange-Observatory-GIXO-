/**
 * Weekly "what changed" report.
 *   tsx scripts/weekly-report.ts                      # the last complete week (Monday to Monday, UTC)
 *   tsx scripts/weekly-report.ts --week 2026-12-14    # the week starting on that Monday
 *   tsx scripts/weekly-report.ts --force              # compute a stored week again (drops any AI wording)
 * Works without ANTHROPIC_API_KEY. With it, a reworded draft is stored too, hidden until a person approves it.
 */
import Anthropic from "@anthropic-ai/sdk";
import { closeDb, getDb } from "../src/lib/db";
import { migrate } from "../src/lib/migrate";
import { SECTIONS, lastCompleteWeek, weekStarting } from "../src/lib/reports/facts";
import { DEFAULT_MONTHLY_REQUEST_CAP, generateReport } from "../src/lib/reports/weekly";

// Migrations and ingestion use the direct (non-pooled) connection: they rely on session state.
process.env.GIXO_DB_CONNECTION ??= "direct";

const args = process.argv.slice(2);
const arg = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};

async function main() {
  const week = arg("week");
  const period = week ? weekStarting(week) : lastCompleteWeek(new Date());
  const cap = Number(process.env.GIXO_AI_MONTHLY_REQUEST_CAP || DEFAULT_MONTHLY_REQUEST_CAP);
  if (!Number.isInteger(cap) || cap < 0) throw new Error("GIXO_AI_MONTHLY_REQUEST_CAP must be a whole number, 0 or more");
  const apiKey = process.env.ANTHROPIC_API_KEY;

  const db = getDb();
  const applied = await migrate(db);
  if (applied.length) console.log(`applied migrations: ${applied.join(", ")}`);
  const r = await generateReport(db, period, { force: args.includes("--force"), client: apiKey ? new Anthropic({ apiKey, timeout: 180_000 }) : null, monthlyRequestCap: cap });

  console.log(`${r.created ? "Stored" : "Already stored (use --force to compute it again)"}: week ${period.start.toISOString().slice(0, 10)}, report ${r.id}, revision ${r.revision}`);
  for (const s of SECTIONS) {
    console.log(`\n${s.title}`);
    for (const f of r.facts.filter((x) => x.section === s.id)) console.log(`- ${f.statement}`);
  }
  // The reworded text itself is not printed: workflow logs of a public repository are public, and nobody has approved it yet.
  if (r.ai) console.log(`\nAI wording: ${r.ai.outcome}; ${r.ai.accepted} sentences accepted, ${r.ai.rejected.length} replaced by the template.${r.aiStatus === "draft" ? " Waiting for approval on the report page." : ""}`);
  await closeDb();
}

main().catch(async (e) => {
  console.error(e);
  await closeDb();
  process.exit(1);
});
