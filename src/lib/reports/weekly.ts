/** Generating, storing, reading and reviewing weekly reports. */
import type { Db } from "../db";
import { computeFacts } from "./facts";
import type { Fact, Period } from "./facts";
import { REPORT_MODEL, mergeSentences, proposeSentences, templateSentences } from "./rewrite";
import type { ModelClient, RejectedSentence, Sentence } from "./rewrite";

export const DEFAULT_MONTHLY_REQUEST_CAP = 10;

export type AiStatus = "none" | "draft" | "approved" | "rejected";

/** What happened to the rewording. `outcome` is "ok", "off" (no API key), "cap_reached", or why the answer was unusable. */
export interface AiDetails {
  outcome: string;
  accepted: number;
  rejected: RejectedSentence[];
}

export interface GeneratedReport {
  id: number;
  revision: number;
  /** False when the week was already stored and `force` was not set; nothing was changed then. */
  created: boolean;
  facts: Fact[];
  aiStatus: AiStatus;
  ai: AiDetails | null;
}

/** Count this request against the monthly cap before sending it. Null when the cap is used up. */
async function reserveRequest(db: Db, cap: number): Promise<number | null> {
  const r = await db.query<{ id: number }>(
    `insert into ai_requests (purpose, model)
     select 'weekly_report', $1 where (select count(*) from ai_requests where requested_at >= date_trunc('month', now())) < $2::int returning id`,
    [REPORT_MODEL, cap],
  );
  return r.rows[0] ? Number(r.rows[0].id) : null;
}

/**
 * Compute and store the report of one finished week. The template version is stored first and is complete on
 * its own. With a client, a rewording is then stored as a draft, which stays hidden until a person approves it.
 */
export async function generateReport(
  db: Db,
  period: Period,
  opts: { force?: boolean; client?: ModelClient | null; monthlyRequestCap?: number; now?: Date } = {},
): Promise<GeneratedReport> {
  if (period.end > (opts.now ?? new Date())) throw new Error(`the week starting ${period.start.toISOString().slice(0, 10)} is not over yet`);
  const existing = (
    await db.query<{ id: number; revision: number; facts: Fact[]; ai_status: AiStatus }>("select id, revision, facts, ai_status from weekly_reports where period_start = $1", [period.start])
  ).rows[0];
  if (existing && !opts.force) return { id: Number(existing.id), revision: Number(existing.revision), created: false, facts: existing.facts, aiStatus: existing.ai_status, ai: null };

  const facts = await computeFacts(db, period);
  const row = (
    await db.query<{ id: number; revision: number }>(
      `insert into weekly_reports (period_start, period_end, facts) values ($1, $2, $3::jsonb)
       on conflict (period_start) do update set facts = excluded.facts, revision = weekly_reports.revision + 1, generated_at = now(),
         ai_status = 'none', ai_model = null, ai_sentences = null, ai_details = null, ai_reviewed_at = null
       returning id, revision`,
      [period.start, period.end, JSON.stringify(facts)],
    )
  ).rows[0];
  const report = { id: Number(row.id), revision: Number(row.revision), created: true, facts };
  if (!opts.client) return { ...report, aiStatus: "none", ai: { outcome: "off", accepted: 0, rejected: [] } };

  const requestId = await reserveRequest(db, opts.monthlyRequestCap ?? DEFAULT_MONTHLY_REQUEST_CAP);
  if (requestId === null) return { ...report, aiStatus: "none", ai: { outcome: "cap_reached", accepted: 0, rejected: [] } };
  const proposal = await proposeSentences(opts.client, facts);
  await db.query("update ai_requests set outcome = $2, input_tokens = $3, output_tokens = $4 where id = $1", [requestId, proposal.outcome, proposal.inputTokens, proposal.outputTokens]);

  const merged = mergeSentences(facts, proposal.sentences);
  const ai: AiDetails = { outcome: proposal.outcome, accepted: merged.accepted, rejected: merged.rejected };
  const aiStatus: AiStatus = merged.accepted ? "draft" : "none";
  await db.query("update weekly_reports set ai_status = $3, ai_model = $4, ai_sentences = $5::jsonb, ai_details = $6::jsonb where id = $1 and revision = $2", [
    report.id,
    report.revision,
    aiStatus,
    REPORT_MODEL,
    merged.accepted ? JSON.stringify(merged.sentences) : null,
    JSON.stringify(ai),
  ]);
  return { ...report, aiStatus, ai };
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

export interface ReportSummary {
  week: string;
}

export interface PublicReport {
  id: number;
  revision: number;
  week: string;
  periodStart: string;
  periodEnd: string;
  generatedAt: string;
  facts: Fact[];
  template: Sentence[];
  /** The reworded version, only when a person has approved it. */
  approved: { sentences: Sentence[]; model: string; reviewedAt: string } | null;
  aiStatus: AiStatus;
}

/** Stored weeks, newest first. Empty before the first report, and before the migration that adds the table has run. */
export async function listReports(db: Db): Promise<ReportSummary[]> {
  const ready = (await db.query<{ ok: boolean }>("select to_regclass('weekly_reports') is not null as ok")).rows[0]?.ok;
  if (!ready) return [];
  return (await db.query<{ period_start: string }>("select period_start from weekly_reports order by period_start desc")).rows.map((r) => ({ week: new Date(r.period_start).toISOString().slice(0, 10) }));
}

export async function getReport(db: Db, week: string): Promise<PublicReport | null> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(week) || Number.isNaN(Date.parse(week))) return null;
  // Unapproved wording never leaves the database through this function.
  const r = (
    await db.query<{ id: number; revision: number; period_start: string; period_end: string; generated_at: string; facts: Fact[]; ai_status: AiStatus; ai_model: string | null; ai_reviewed_at: string | null; ai_sentences: Sentence[] | null }>(
      `select id, revision, period_start, period_end, generated_at, facts, ai_status, ai_model, ai_reviewed_at,
              case when ai_status = 'approved' then ai_sentences end as ai_sentences
       from weekly_reports where period_start = $1::timestamptz`,
      [`${week}T00:00:00Z`],
    )
  ).rows[0];
  if (!r) return null;
  const iso = (v: string) => new Date(v).toISOString();
  return {
    id: Number(r.id),
    revision: Number(r.revision),
    week,
    periodStart: iso(r.period_start),
    periodEnd: iso(r.period_end),
    generatedAt: iso(r.generated_at),
    facts: r.facts,
    template: templateSentences(r.facts),
    approved: r.ai_sentences && r.ai_model && r.ai_reviewed_at ? { sentences: r.ai_sentences, model: r.ai_model, reviewedAt: iso(r.ai_reviewed_at) } : null,
    aiStatus: r.ai_status,
  };
}

// ---------------------------------------------------------------------------
// Review (admin token required; see /api/reports/action)
// ---------------------------------------------------------------------------

export async function getDraft(db: Db, id: number): Promise<{ revision: number; status: AiStatus; model: string | null; sentences: Sentence[]; rejected: RejectedSentence[] } | null> {
  const r = (
    await db.query<{ revision: number; ai_status: AiStatus; ai_model: string | null; ai_sentences: Sentence[] | null; ai_details: AiDetails | null }>(
      "select revision, ai_status, ai_model, ai_sentences, ai_details from weekly_reports where id = $1",
      [id],
    )
  ).rows[0];
  if (!r?.ai_sentences) return null;
  return { revision: Number(r.revision), status: r.ai_status, model: r.ai_model, sentences: r.ai_sentences, rejected: r.ai_details?.rejected ?? [] };
}

/**
 * Record a person's decision. `revision` is the version they read: if the report was generated again since,
 * nothing is approved. Approved wording can later be rejected, which takes it off the page again.
 */
export async function reviewDraft(db: Db, id: number, revision: number, decision: "approved" | "rejected"): Promise<boolean> {
  const r = await db.query<{ id: number }>(
    `update weekly_reports set ai_status = $3, ai_reviewed_at = now()
     where id = $1 and revision = $2 and ai_sentences is not null and ai_status = any($4::text[]) returning id`,
    [id, revision, decision, decision === "approved" ? ["draft", "rejected"] : ["draft", "approved"]],
  );
  return r.rows.length > 0;
}
