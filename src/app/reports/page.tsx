import Link from "next/link";
import { notFound } from "next/navigation";
import { ReportReview } from "@/components/ReportReview";
import { Empty, NotConfigured, PageHeader, Panel, Section } from "@/components/ui";
import { formatInt, formatUtc } from "@/lib/format";
import { SECTIONS } from "@/lib/reports/facts";
import type { Evidence, Fact, SourceLink } from "@/lib/reports/facts";
import type { Sentence } from "@/lib/reports/rewrite";
import { getReport, listReports } from "@/lib/reports/weekly";
import { withDb } from "@/lib/server";

export const dynamic = "force-dynamic";
export const metadata = { title: "Weekly reports" };

/** Links shown in full under a sentence; the rest of the evidence folds away. */
function Sources({ facts }: { facts: Fact[] }) {
  const links = [...new Map(facts.flatMap((f) => f.links).map((l) => [l.href, l])).values()];
  const evidence = facts.flatMap((f) => f.evidence);
  return (
    <div className="mt-1 text-xs text-muted">
      <span>Source: </span>
      {links.map((l, i) => (
        <span key={l.href}>
          {i > 0 && ", "}
          <SourceAnchor link={l} />
        </span>
      ))}
      {evidence.length > 0 && (
        <details className="mt-1">
          <summary className="cursor-pointer">Stored records behind this</summary>
          <ul className="mt-1 space-y-1 border-l border-rule pl-3">
            {evidence.slice(0, 50).map((e, i) => (
              <li key={i} className="break-words">{describe(e)}</li>
            ))}
            {evidence.length > 50 && <li>and {formatInt(evidence.length - 50)} more</li>}
          </ul>
        </details>
      )}
    </div>
  );
}

function SourceAnchor({ link }: { link: SourceLink }) {
  const cls = "text-recent underline";
  if (link.href.startsWith("/")) return <Link className={cls} href={link.href}>{link.label}</Link>;
  return <a className={cls} href={link.href} rel="noreferrer noopener" target="_blank">{link.label}</a>;
}

function describe(e: Evidence): string {
  const at = e.at ? `, ${formatUtc(e.at)}` : "";
  if (e.where) return `${e.table}: ${formatInt(e.rows ?? 0)} rows where ${e.where}${e.at ? `, newest ${formatUtc(e.at)}` : ""}`;
  return `${e.table}: ${Object.entries(e.key ?? {}).map(([k, v]) => `${k} ${v}`).join(", ")}${at}`;
}

export default async function ReportsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const data = await withDb(async (db) => {
    const weeks = (await listReports(db)).map((r) => r.week);
    const week = typeof sp.week === "string" ? sp.week : weeks[0];
    return { weeks, report: week && weeks.includes(week) ? await getReport(db, week) : null };
  });
  if (!data) return <NotConfigured />;
  const { weeks, report } = data;
  if (!report) {
    if (sp.week !== undefined) notFound();
    return (
      <div className="mx-auto max-w-[1100px]">
        <PageHeader title="Weekly reports" lede="What changed in GIXO's records from one week to the next." />
        <Empty>No weekly report has been stored yet. The first one is generated on the Monday after a full week of ingestion.</Empty>
      </div>
    );
  }

  const showApproved = report.approved !== null && sp.wording !== "template";
  const sentences: Sentence[] = showApproved ? report.approved!.sentences : report.template;
  const facts = new Map(report.facts.map((f) => [f.id, f]));
  const lastDay = new Date(new Date(report.periodEnd).getTime() - 1);
  return (
    <div className="mx-auto max-w-[1100px]">
      <PageHeader
        title={`What changed, ${report.week} to ${formatUtc(lastDay, false)}`}
        lede={
          <>
            Every sentence is computed from stored records and links to them. Unknowns are shown as N/A. Computed {formatUtc(report.generatedAt)}; see the{" "}
            <Link className="underline" href="/methodology">methodology</Link>.
          </>
        }
      />
      {report.approved && (
        <p className="mb-6 text-sm text-muted">
          {showApproved ? (
            <>
              Worded by AI ({report.approved.model}) from the computed facts only, checked against them, and approved by a person on {formatUtc(report.approved.reviewedAt, false)}.{" "}
              <Link className="underline" href={`/reports?week=${report.week}&wording=template`}>Show the template wording</Link>
            </>
          ) : (
            <>
              Template wording, no AI. <Link className="underline" href={`/reports?week=${report.week}`}>Show the reviewed AI wording</Link>
            </>
          )}
        </p>
      )}
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_14rem]">
        <div className="min-w-0">
          {SECTIONS.map((s) => {
            const mine = sentences.filter((x) => facts.get(x.factIds[0])?.section === s.id);
            if (!mine.length) return null;
            return (
              <Section key={s.id} title={s.title}>
                <ul className="space-y-4">
                  {mine.map((x, i) => (
                    <li key={i} className="border-l-2 border-rule pl-4">
                      <p className="max-w-[72ch] leading-relaxed">{x.text}</p>
                      <Sources facts={x.factIds.flatMap((id) => facts.get(id) ?? [])} />
                    </li>
                  ))}
                </ul>
              </Section>
            );
          })}
        </div>
        <aside>
          <h2 className="mb-2 font-cond text-lg font-semibold">All weeks</h2>
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm lg:block lg:space-y-1">
            {weeks.map((w) => (
              <li key={w}>
                <Link href={`/reports?week=${w}`} aria-current={w === report.week ? "page" : undefined} className={w === report.week ? "text-ink" : "text-muted underline"}>
                  {w}
                </Link>
              </li>
            ))}
          </ul>
        </aside>
      </div>
      {report.aiStatus !== "none" && (
        <Panel className="mt-4 p-4">
          <h2 className="mb-1 font-cond text-lg font-semibold">Review the AI wording</h2>
          <p className="mb-3 text-sm text-muted">
            {report.aiStatus === "draft" ? "An AI-worded version is waiting for review. Visitors see the template until it is approved." : `The AI-worded version was ${report.aiStatus}.`}
          </p>
          <ReportReview id={report.id} />
        </Panel>
      )}
    </div>
  );
}
