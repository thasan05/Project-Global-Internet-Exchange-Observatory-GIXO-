import Link from "next/link";
import { notFound } from "next/navigation";
import { NA, NotConfigured, PageHeader, Panel, Section, StatusBadge } from "@/components/ui";
import { PROVIDER_LABEL, formatBps } from "@/lib/format";
import { countryName } from "@/lib/geo/countries";
import { getAsnDetail } from "@/lib/queries";
import { withDb } from "@/lib/server";

export const dynamic = "force-dynamic";

export default async function AsnPage({ params }: { params: Promise<{ asn: string }> }) {
  const { asn: raw } = await params;
  const asn = Number(raw.replace(/^as/i, ""));
  if (!Number.isSafeInteger(asn) || asn <= 0) notFound();
  const d = await withDb((db) => getAsnDetail(db, asn));
  if (!d) return <NotConfigured />;
  if (!d.as && !d.exchanges.length) notFound();
  const n = d.network as Record<string, unknown> | null;
  return (
    <div className="mx-auto max-w-[1100px]">
      <nav className="mb-3 text-sm text-muted"><Link href="/networks" className="underline">Autonomous systems</Link></nav>
      <PageHeader title={`AS${asn}`} lede={(d.as?.name as string) ?? undefined} />
      {n && (
        <p className="mb-6 text-sm text-muted">
          {[n.info_type, n.info_scope].filter(Boolean).join(", ")}
          {n.website ? <> · <a className="text-recent underline" href={String(n.website)} rel="noreferrer noopener" target="_blank">{String(n.website)}</a></> : null}
          {" · "}
          <a className="text-recent underline" href={`https://www.peeringdb.com/net/${n.peeringdb_id}`} rel="noreferrer noopener" target="_blank">PeeringDB record</a>
        </p>
      )}
      <Section title={`Present at ${d.exchanges.length} exchanges`}>
        <Panel className="overflow-x-auto">
          <table className="data">
            <thead><tr><th>Exchange</th><th>Location</th><th>Availability</th><th className="r">Port speed</th><th>Listed by</th></tr></thead>
            <tbody>
              {d.exchanges.map((e) => (
                <tr key={String(e.slug)}>
                  <td><Link className="hover:underline" href={`/exchanges/${e.slug}`}>{String(e.name)}</Link></td>
                  <td className="text-muted">{[e.city, countryName(e.country as string)].filter(Boolean).join(", ")}</td>
                  <td><StatusBadge status={String(e.status)} /></td>
                  <td className="r num">{e.speed ? formatBps(Number(e.speed)) : <NA />}</td>
                  <td className="text-muted">{(e.providers as string[]).map((p) => PROVIDER_LABEL[p] ?? p).join(", ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      </Section>
    </div>
  );
}
