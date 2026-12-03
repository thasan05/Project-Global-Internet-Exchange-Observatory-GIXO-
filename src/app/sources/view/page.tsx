import Link from "next/link";
import { notFound } from "next/navigation";
import { SourceActions } from "@/components/SourceActions";
import { HealthBadge, NA, NotConfigured, PageHeader, Panel, Section, When } from "@/components/ui";
import { PROVIDER_LABEL, formatInt, formatUtc } from "@/lib/format";
import { stripSecrets } from "@/lib/ingestion/store";
import { getSource } from "@/lib/queries";
import { withDb } from "@/lib/server";

export const dynamic = "force-dynamic";
export const metadata = { title: "Source" };

function prettyBody(raw: string, contentType: string | null): string {
  if (contentType?.includes("json")) {
    try {
      return JSON.stringify(JSON.parse(raw), null, 2).slice(0, 64 * 1024);
    } catch {
      /* truncated JSON: show as-is */
    }
  }
  return raw;
}

export default async function SourceView({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const { id } = await searchParams;
  if (!id) notFound();
  const d = await withDb((db) => getSource(db, id));
  if (d === null) return <NotConfigured />;
  if (!d) notFound();
  const s = d.source;
  const facts: [string, React.ReactNode][] = [
    ["Provider", PROVIDER_LABEL[String(s.provider)] ?? String(s.provider)],
    ["Kind", String(s.kind)],
    ["Endpoint", <span key="e" className="break-all">{stripSecrets(String(s.endpoint))}</span>],
    ["Format", String(s.format)],
    ["Authentication", s.auth_required ? "Required" : "Public"],
    ["Licence", (s.license as string) ?? <NA />],
    ["Discovered via", (s.discovered_via as string) ?? "Built-in registry"],
    ["Refresh interval", s.refresh_interval_seconds ? `${Math.round(Number(s.refresh_interval_seconds) / 60)} min` : <NA />],
    ["Exchange", s.exchange_slug ? <Link key="x" className="underline" href={`/exchanges/${s.exchange_slug}`}>{String(s.exchange_name)}</Link> : <NA />],
    ["Health", <HealthBadge key="h" health={String(s.health)} />],
    ["Health note", (s.health_reason as string) ?? <NA />],
    ["Verification", String(s.verification).replace("_", " ")],
    ["Circuit breaker", `${s.circuit_state}, ${s.consecutive_failures} consecutive failures`],
    ["Last attempt", <When key="a" at={s.last_attempt_at as string} />],
    ["Last success", <When key="b" at={s.last_success_at as string} />],
    ["Last HTTP status", (s.last_http_status as number) ?? <NA />],
    ["Average response", s.avg_response_ms ? `${s.avg_response_ms} ms` : <NA />],
    ["Newest observation", s.latest_observation_at ? formatUtc(s.latest_observation_at as string) : <NA />],
    ["Last error", (s.last_error as string) ?? <NA />],
  ];
  const actionable = s.kind !== "directory";
  return (
    <div className="mx-auto max-w-[1300px]">
      <nav className="mb-3 text-sm text-muted"><Link href="/sources" className="underline">Data sources</Link></nav>
      <PageHeader title={String(s.name)} lede={<span className="break-all">{String(s.id)}</span>} />
      <div className="grid gap-6 lg:grid-cols-[1fr_24rem]">
        <div className="min-w-0">
          <Section title="Latest raw response" note="Read-only, first 64 KB, rendered as text. Request headers and credentials are never stored.">
            <Panel className="p-0">
              {d.raw ? (
                <>
                  <div className="flex flex-wrap gap-x-5 gap-y-1 border-b border-rule px-4 py-2 text-xs text-muted">
                    <span>{formatUtc(d.raw.fetched_at as string)}</span>
                    <span>HTTP {String(d.raw.http_status)}</span>
                    <span>{String(d.raw.content_type || "unknown type")}</span>
                    <span>{formatInt(Number(d.raw.bytes))} bytes</span>
                    <span className="break-all">sha256 {String(d.raw.sha256).slice(0, 16)}…</span>
                  </div>
                  <pre className="max-h-[32rem] overflow-auto whitespace-pre-wrap break-all p-4 text-xs leading-relaxed text-[#b9c7db]">{prettyBody(String(d.raw.body_excerpt ?? ""), d.raw.content_type as string)}</pre>
                </>
              ) : (
                <p className="p-5 text-sm text-muted">No response recorded yet.</p>
              )}
            </Panel>
          </Section>
          <Section title="Ingestion log" note="Most recent 100 entries">
            <Panel className="max-h-[30rem] overflow-auto">
              {d.logs.length === 0 ? (
                <p className="p-5 text-sm text-muted">No log entries.</p>
              ) : (
                <table className="data">
                  <thead className="sticky top-0 bg-panel"><tr><th>Time</th><th>Level</th><th>Message</th><th className="r">HTTP</th><th className="r">Duration</th></tr></thead>
                  <tbody>
                    {d.logs.map((l, i) => (
                      <tr key={i}>
                        <td className="whitespace-nowrap text-muted">{formatUtc(l.at as string)}</td>
                        <td className={l.level === "error" ? "text-unavailable" : l.level === "warn" ? "text-outbound" : "text-muted"}>{String(l.level)}</td>
                        <td className="break-words">{String(l.message)}</td>
                        <td className="r num">{(l.http_status as number) ?? ""}</td>
                        <td className="r num">{l.duration_ms ? `${l.duration_ms} ms` : ""}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Panel>
          </Section>
        </div>
        <aside className="space-y-6">
          <Panel className="p-4">
            <dl className="space-y-2 text-sm">
              {facts.map(([k, v]) => (
                <div key={k}>
                  <dt className="text-muted">{k}</dt>
                  <dd className="break-words">{v}</dd>
                </div>
              ))}
            </dl>
          </Panel>
          <Panel className="p-4">
            <h2 className="mb-2 font-cond text-lg font-semibold">Actions</h2>
            <SourceActions id={String(s.id)} disabledReason={actionable ? null : "Directory sources are refreshed by the scheduled worker only."} />
          </Panel>
        </aside>
      </div>
    </div>
  );
}
