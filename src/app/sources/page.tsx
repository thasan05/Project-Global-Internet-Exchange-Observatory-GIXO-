import Link from "next/link";
import { HealthBadge, NA, NotConfigured, PageHeader, Panel, Section, When } from "@/components/ui";
import { PROVIDER_LABEL, formatInt } from "@/lib/format";
import { getSources } from "@/lib/queries";
import { withDb } from "@/lib/server";

export const dynamic = "force-dynamic";
export const metadata = { title: "Data sources" };

export default async function SourcesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const all = await withDb(getSources);
  if (!all) return <NotConfigured />;
  const rows = all.filter((s) => (!sp.provider || s.provider === sp.provider) && (!sp.health || s.health === sp.health) && (!sp.kind || s.kind === sp.kind));
  const providers = [...new Set(all.map((s) => String(s.provider)))];
  const count = (f: (s: Record<string, unknown>) => boolean) => all.filter(f).length;
  const stats: [string, number, string][] = [
    ["Discovered endpoints", all.length, ""],
    ["Verified", count((s) => s.verification === "verified"), "?"],
    ["Accessible now", count((s) => ["healthy", "stale", "degraded"].includes(String(s.health))), ""],
    ["Failing", count((s) => s.health === "failing"), "health=failing"],
    ["Stale", count((s) => s.health === "stale"), "health=stale"],
    ["Restricted", count((s) => s.health === "restricted"), "health=restricted"],
  ];
  return (
    <div className="mx-auto max-w-[1500px]">
      <PageHeader
        title="Data sources"
        lede="Every endpoint the worker knows about, how it was discovered, and what happened the last time it was called. A source is verified only after a real response passed schema validation."
      />
      <dl className="mb-6 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-rule bg-rule sm:grid-cols-3 lg:grid-cols-6">
        {stats.map(([label, n, q]) => (
          <div key={label} className="bg-panel px-4 py-3">
            <dt className="text-sm text-muted">{q && q !== "?" ? <Link className="underline" href={`/sources?${q}`}>{label}</Link> : label}</dt>
            <dd className="num text-2xl">{formatInt(n)}</dd>
          </div>
        ))}
      </dl>
      <Section title="Coverage by provider">
        <Panel className="overflow-x-auto">
          <table className="data">
            <thead><tr><th>Provider</th><th className="r">Endpoints</th><th className="r">Verified</th><th className="r">Healthy</th><th className="r">Stale</th><th className="r">Failing or restricted</th><th className="r">Avg response</th></tr></thead>
            <tbody>
              {providers.map((p) => {
                const s = all.filter((x) => x.provider === p);
                const ms = s.map((x) => Number(x.avg_response_ms)).filter((x) => x > 0);
                return (
                  <tr key={p}>
                    <td><Link className="hover:underline" href={`/sources?provider=${p}`}>{PROVIDER_LABEL[p] ?? p}</Link></td>
                    <td className="r num">{s.length}</td>
                    <td className="r num">{s.filter((x) => x.verification === "verified").length}</td>
                    <td className="r num">{s.filter((x) => x.health === "healthy").length}</td>
                    <td className="r num">{s.filter((x) => x.health === "stale").length}</td>
                    <td className="r num">{s.filter((x) => ["failing", "restricted"].includes(String(x.health))).length}</td>
                    <td className="r num">{ms.length ? `${Math.round(ms.reduce((a, b) => a + b, 0) / ms.length)} ms` : <NA />}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Panel>
      </Section>
      <Section title="Endpoints" note={`${rows.length} shown${sp.provider || sp.health || sp.kind ? " · " : ""}${sp.provider || sp.health || sp.kind ? "filtered" : ""}`}>
        {(sp.provider || sp.health || sp.kind) && <Link className="mb-2 inline-block text-sm underline" href="/sources">Clear filter</Link>}
        <Panel className="overflow-x-auto">
          <table className="data">
            <thead><tr><th>Source</th><th>Kind</th><th>Exchange</th><th>Health</th><th>Verification</th><th>Last success</th><th>Newest sample</th><th className="r">Avg response</th><th className="r">Samples</th><th>Last error</th></tr></thead>
            <tbody>
              {rows.map((s) => (
                <tr key={String(s.id)}>
                  <td className="max-w-[22rem]"><Link className="break-words hover:underline" href={`/sources/view?id=${encodeURIComponent(String(s.id))}`}>{String(s.name)}</Link></td>
                  <td className="text-muted">{String(s.kind)}</td>
                  <td>{s.exchange_slug ? <Link className="hover:underline" href={`/exchanges/${s.exchange_slug}`}>{String(s.exchange_name)}</Link> : <NA />}</td>
                  <td><HealthBadge health={String(s.health)} /></td>
                  <td className="text-muted">{String(s.verification).replace("_", " ")}</td>
                  <td><When at={s.last_success_at as string} /></td>
                  <td><When at={s.latest_observation_at as string} /></td>
                  <td className="r num">{s.avg_response_ms ? `${s.avg_response_ms} ms` : <NA />}</td>
                  <td className="r num">{Number(s.samples) ? formatInt(Number(s.samples)) : <NA />}</td>
                  <td className="max-w-[18rem] text-xs text-muted">{(s.last_error as string) ?? (s.health_reason as string) ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      </Section>
    </div>
  );
}
