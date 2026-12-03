import Link from "next/link";
import { NA, NotConfigured, PageHeader, Panel, Section } from "@/components/ui";
import { formatBps, formatInt } from "@/lib/format";
import { getAsns, getOverview } from "@/lib/queries";
import { withDb } from "@/lib/server";

export const dynamic = "force-dynamic";
export const metadata = { title: "Autonomous systems" };

export default async function NetworksPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const { q } = await searchParams;
  const data = await withDb(async (db) => ({ rows: await getAsns(db, q, 200), o: await getOverview(db) }));
  if (!data) return <NotConfigured />;
  return (
    <div className="mx-auto max-w-[1300px]">
      <PageHeader
        title="Autonomous systems"
        lede={`${formatInt(data.o.members.asns)} distinct ASNs hold ${formatInt(data.o.members.memberships)} exchange memberships, combined from PeeringDB port assignments and exchanges' own IX-F member exports. Membership is not traffic: an ASN present at many exchanges may still exchange little traffic.`}
      />
      <form className="mb-4 flex gap-2" method="get">
        <label className="sr-only" htmlFor="q">ASN or network name</label>
        <input id="q" name="q" defaultValue={q} placeholder="ASN or network name, e.g. AS13335" className="w-72 rounded-md border border-rule bg-panel px-2.5 py-1.5 text-sm" />
        <button className="rounded-md bg-panel-2 px-3 py-1.5 text-sm hover:bg-rule">Search</button>
      </form>
      <Section title={q ? `Results for “${q}”` : "Most widely connected ASNs"}>
        <Panel className="overflow-x-auto">
          <table className="data">
            <thead><tr><th>ASN</th><th>Network</th><th>Type</th><th className="r">Exchanges</th><th className="r">Countries</th><th className="r">Provisioned ports (PeeringDB)</th></tr></thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={String(r.asn)}>
                  <td className="num"><Link className="hover:underline" href={`/networks/${r.asn}`}>AS{String(r.asn)}</Link></td>
                  <td>{(r.name as string) ?? <NA />}</td>
                  <td className="text-muted">{(r.info_type as string) || <NA />}</td>
                  <td className="r num">{formatInt(Number(r.exchanges))}</td>
                  <td className="r num">{formatInt(Number(r.countries))}</td>
                  <td className="r num">{r.pdb_capacity ? formatBps(Number(r.pdb_capacity)) : <NA />}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {data.rows.length === 0 && <p className="p-5 text-sm text-muted">No ASN matches that search.</p>}
        </Panel>
      </Section>
    </div>
  );
}
