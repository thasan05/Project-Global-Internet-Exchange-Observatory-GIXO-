import Link from "next/link";
import { NotConfigured, PageHeader, Panel, Section, When } from "@/components/ui";
import { formatInt, formatUtc } from "@/lib/format";
import { getJobs, getRecentErrors, getSources } from "@/lib/queries";
import { withDb } from "@/lib/server";

export const dynamic = "force-dynamic";
export const metadata = { title: "System health" };

export default async function HealthPage() {
  const data = await withDb(async (db) => {
    const [jobs, errors, sources, size] = await Promise.all([
      getJobs(db, 40),
      getRecentErrors(db, 60),
      getSources(db),
      db.query<Record<string, unknown>>(
        `select (select count(*)::int from traffic_measurements) as measurements, (select count(*)::int from exchanges) as exchanges,
                (select count(*)::int from exchange_members) as memberships, (select count(*)::int from ingestion_logs) as logs,
                pg_database_size(current_database()) as bytes`,
      ),
    ]);
    return { jobs, errors, sources, size: size.rows[0] };
  });
  if (!data) return <NotConfigured />;
  const { jobs, errors, sources, size } = data;
  const lastTraffic = jobs.find((j) => j.job_type === "traffic" && j.finished_at);
  const lastDirectory = jobs.find((j) => j.job_type === "directory" && j.finished_at);
  const trafficOverdue = !lastTraffic || Date.now() - new Date(lastTraffic.finished_at as string).getTime() > 45 * 60_000;
  const open = sources.filter((s) => s.circuit_state === "open");
  const byHealth = (h: string) => sources.filter((s) => s.health === h).length;
  return (
    <div className="mx-auto max-w-[1300px]">
      <PageHeader title="System health" lede="The ingestion worker runs on a schedule, independent of anyone viewing this site. This page shows whether it is keeping up." />
      <dl className="mb-6 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-rule bg-rule md:grid-cols-4">
        <div className="bg-panel px-4 py-3">
          <dt className="text-sm text-muted">Traffic ingestion</dt>
          <dd className={trafficOverdue ? "text-unavailable" : ""}>{lastTraffic ? <>Last finished <When at={lastTraffic.finished_at as string} /></> : "Never run"}{trafficOverdue && lastTraffic ? " (overdue)" : ""}</dd>
        </div>
        <div className="bg-panel px-4 py-3">
          <dt className="text-sm text-muted">Directory ingestion</dt>
          <dd>{lastDirectory ? <When at={lastDirectory.finished_at as string} /> : "Never run"}</dd>
        </div>
        <div className="bg-panel px-4 py-3">
          <dt className="text-sm text-muted">Sources by health</dt>
          <dd className="num text-sm">{["healthy", "stale", "degraded", "failing", "restricted"].map((h) => `${byHealth(h)} ${h}`).join(", ")}</dd>
        </div>
        <div className="bg-panel px-4 py-3">
          <dt className="text-sm text-muted">Database</dt>
          <dd className="num text-sm">{formatInt(Number(size.measurements))} measurements, {(Number(size.bytes) / 1e6).toFixed(0)} MB</dd>
        </div>
      </dl>

      <Section title="Ingestion jobs" note="Most recent 40">
        <Panel className="overflow-x-auto">
          <table className="data">
            <thead><tr><th className="r">Job</th><th>Type</th><th>Trigger</th><th>Status</th><th>Started</th><th className="r">Duration</th><th className="r">Sources ok / failed / skipped</th><th className="r">Rows</th><th className="r">Requests</th></tr></thead>
            <tbody>
              {jobs.map((j) => {
                const s = (j.stats ?? {}) as { sources?: { ok: number; failed: number; skipped: number }; rows?: number; requests?: number };
                const dur = j.finished_at ? (new Date(j.finished_at as string).getTime() - new Date(j.started_at as string).getTime()) / 1000 : null;
                return (
                  <tr key={String(j.id)}>
                    <td className="r num text-faint">{String(j.id)}</td>
                    <td>{String(j.job_type)}</td>
                    <td className="text-muted">{String(j.trigger)}</td>
                    <td className={j.status === "failed" ? "text-unavailable" : j.status === "partial" ? "text-outbound" : ""}>{String(j.status)}</td>
                    <td className="whitespace-nowrap">{formatUtc(j.started_at as string)}</td>
                    <td className="r num">{dur === null ? "running" : `${Math.round(dur)} s`}</td>
                    <td className="r num">{s.sources ? `${s.sources.ok} / ${s.sources.failed} / ${s.sources.skipped}` : ""}</td>
                    <td className="r num">{s.rows !== undefined ? formatInt(s.rows) : ""}</td>
                    <td className="r num">{s.requests !== undefined ? formatInt(s.requests) : ""}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {jobs.length === 0 && <p className="p-5 text-sm text-muted">No ingestion job has run against this database yet.</p>}
        </Panel>
      </Section>

      <div className="grid gap-6 lg:grid-cols-[1fr_1.3fr]">
        <Section title="Open circuit breakers" note="Paused after repeated failures; retried with growing back-off">
          <Panel className="overflow-x-auto">
            {open.length === 0 ? <p className="p-5 text-sm text-muted">None.</p> : (
              <table className="data">
                <thead><tr><th>Source</th><th className="r">Failures</th><th>Last attempt</th></tr></thead>
                <tbody>
                  {open.map((s) => (
                    <tr key={String(s.id)}>
                      <td><Link className="break-all hover:underline" href={`/sources/view?id=${encodeURIComponent(String(s.id))}`}>{String(s.name)}</Link></td>
                      <td className="r num">{String(s.consecutive_failures)}</td>
                      <td><When at={s.last_attempt_at as string} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Panel>
        </Section>
        <Section title="Recent warnings and errors">
          <Panel className="max-h-[32rem] overflow-auto">
            {errors.length === 0 ? <p className="p-5 text-sm text-muted">None recorded.</p> : (
              <table className="data">
                <thead className="sticky top-0 bg-panel"><tr><th>Time</th><th>Source</th><th>Message</th></tr></thead>
                <tbody>
                  {errors.map((e, i) => (
                    <tr key={i}>
                      <td className="whitespace-nowrap text-muted">{formatUtc(e.at as string)}</td>
                      <td className="max-w-[14rem] break-all text-xs">{e.source_id ? <Link className="hover:underline" href={`/sources/view?id=${encodeURIComponent(String(e.source_id))}`}>{String(e.source_id)}</Link> : "job"}</td>
                      <td className={e.level === "error" ? "text-unavailable" : "text-outbound"}>{String(e.message)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Panel>
        </Section>
      </div>
    </div>
  );
}
