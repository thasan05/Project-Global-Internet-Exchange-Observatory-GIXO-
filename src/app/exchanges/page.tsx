import Link from "next/link";
import { NA, NotConfigured, PageHeader, Panel, Section, StatusBadge, When } from "@/components/ui";
import { PROVIDER_LABEL, STATUS_LABEL, STATUS_ORDER, formatBps, formatInt, formatPct, formatUtc } from "@/lib/format";
import { countryName, REGIONS } from "@/lib/geo/countries";
import { getRanking, listExchanges } from "@/lib/queries";
import { withDb } from "@/lib/server";

export const dynamic = "force-dynamic";
export const metadata = { title: "Exchanges" };

type SP = Promise<Record<string, string | undefined>>;
const PAGE = 100;

export default async function ExchangesPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page ?? 1) || 1);
  const data = await withDb(async (db) => {
    const [list, ranking] = await Promise.all([
      listExchanges(db, { q: sp.q, region: sp.region, country: sp.country, status: sp.status, provider: sp.provider, sort: sp.sort, limit: PAGE, offset: (page - 1) * PAGE }),
      getRanking(db, 200),
    ]);
    return { list, ranking };
  });
  if (!data) return <NotConfigured />;
  const { list, ranking } = data;
  const qs = (patch: Record<string, string | undefined>) => {
    const u = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...sp, ...patch })) if (v) u.set(k, v);
    return `/exchanges?${u.toString()}`;
  };
  const field = "rounded-md border border-rule bg-panel px-2.5 py-1.5 text-sm text-ink";
  const pages = Math.ceil(list.total / PAGE);

  return (
    <div className="mx-auto max-w-[1400px]">
      <PageHeader
        title="Exchanges"
        lede="Every exchange discovered across PeeringDB, Euro-IX IXPDB and PCH, merged into one canonical record per exchange. Traffic figures exist only where an exchange publishes a machine-readable feed."
      />

      <Section
        title="Measured throughput ranking"
        note="Ranks only exchanges with a real sample in the last 30 minutes. Utilisation is the 24 h peak over provisioned member-port capacity."
        className="scroll-mt-6"
      >
        <span id="ranking" />
        <Panel className="overflow-x-auto">
          {ranking.length === 0 ? (
            <p className="p-5 text-sm text-muted">No exchange has a sample inside the live window, so there is nothing comparable to rank.</p>
          ) : (
            <table className="data">
              <thead>
                <tr>
                  <th className="r">#</th>
                  <th>Exchange</th>
                  <th>Country</th>
                  <th className="r">Inbound</th>
                  <th className="r">Outbound</th>
                  <th className="r">Throughput</th>
                  <th className="r">24 h peak</th>
                  <th className="r">Capacity</th>
                  <th className="r">Utilisation</th>
                  <th>Last update</th>
                  <th>Source</th>
                </tr>
              </thead>
              <tbody>
                {ranking.map((r, i) => (
                  <tr key={r.id}>
                    <td className="r num text-faint">{i + 1}</td>
                    <td>
                      <Link href={`/exchanges/${r.slug}`} className="hover:underline">
                        {r.name}
                      </Link>
                    </td>
                    <td className="text-muted">{countryName(r.country) ?? "N/A"}</td>
                    <td className="r num">{r.inboundBps === null ? <NA /> : formatBps(r.inboundBps)}</td>
                    <td className="r num">{r.outboundBps === null ? <NA /> : formatBps(r.outboundBps)}</td>
                    <td className="r num" title={r.measurementType === "measured_aggregate" ? "Source-published aggregate" : "max(inbound, outbound)"}>
                      {formatBps(r.throughputBps)}
                    </td>
                    <td className="r num">{r.peak24hBps === null ? <NA /> : formatBps(r.peak24hBps)}</td>
                    <td className="r num" title={r.capacityMetric ?? ""}>{r.capacityBps === null ? <NA /> : formatBps(r.capacityBps)}</td>
                    <td className="r num">{r.utilization === null ? <NA /> : formatPct(r.utilization)}</td>
                    <td title={formatUtc(r.ts)}>
                      <When at={r.ts} />
                    </td>
                    <td className="whitespace-nowrap text-muted">{PROVIDER_LABEL[r.provider] ?? r.provider}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>
      </Section>

      <Section title="Directory" note={`${formatInt(list.total)} exchanges match`}>
        <form className="mb-3 flex flex-wrap items-end gap-2" method="get" action="/exchanges">
          <label className="text-sm">
            <span className="mb-1 block text-muted">Search</span>
            <input name="q" defaultValue={sp.q} placeholder="Name, alias or city" className={`${field} w-56`} />
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-muted">Region</span>
            <select name="region" defaultValue={sp.region ?? ""} className={field}>
              <option value="">All</option>
              {REGIONS.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-muted">Country code</span>
            <input name="country" defaultValue={sp.country} maxLength={2} placeholder="e.g. BD" className={`${field} w-24 uppercase`} />
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-muted">Availability</span>
            <select name="status" defaultValue={sp.status ?? ""} className={field}>
              <option value="">All</option>
              {STATUS_ORDER.map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABEL[s]}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-muted">Provider</span>
            <select name="provider" defaultValue={sp.provider ?? ""} className={field}>
              <option value="">Any</option>
              {["peeringdb", "ixpdb", "pch", "decix"].map((p) => (
                <option key={p} value={p}>
                  {PROVIDER_LABEL[p]}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-muted">Sort by</span>
            <select name="sort" defaultValue={sp.sort ?? "name"} className={field}>
              <option value="name">Name</option>
              <option value="status">Availability</option>
              <option value="members">Member ASNs</option>
              <option value="capacity">Capacity</option>
              <option value="updated">Latest traffic</option>
            </select>
          </label>
          <button className="rounded-md bg-panel-2 px-3 py-1.5 text-sm hover:bg-rule">Apply filters</button>
          <Link href="/exchanges" className="px-2 py-1.5 text-sm text-muted underline">
            Clear
          </Link>
        </form>
        <Panel className="overflow-x-auto">
          <table className="data">
            <thead>
              <tr>
                <th>Exchange</th>
                <th>Location</th>
                <th>Region</th>
                <th>Availability</th>
                <th className="r">Member ASNs</th>
                <th className="r">Capacity</th>
                <th>Latest traffic</th>
                <th>Listed by</th>
              </tr>
            </thead>
            <tbody>
              {list.rows.map((r) => (
                <tr key={r.id}>
                  <td>
                    <Link href={`/exchanges/${r.slug}`} className="hover:underline">
                      {r.name}
                    </Link>
                  </td>
                  <td className="text-muted">{[r.city, countryName(r.country)].filter(Boolean).join(", ") || "N/A"}</td>
                  <td className="text-muted">{r.region ?? "N/A"}</td>
                  <td>
                    <StatusBadge status={r.status} />
                  </td>
                  <td className="r num">{r.memberAsns ? formatInt(r.memberAsns) : <NA />}</td>
                  <td className="r num">{r.capacityBps === null ? <NA /> : formatBps(r.capacityBps)}</td>
                  <td>
                    <When at={r.latestTrafficAt} />
                  </td>
                  <td className="text-xs text-muted">{r.providers.map((p) => PROVIDER_LABEL[p] ?? p).join(", ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
        {pages > 1 && (
          <nav aria-label="Pagination" className="mt-3 flex items-center gap-3 text-sm">
            {page > 1 && (
              <Link className="underline" href={qs({ page: String(page - 1) })}>
                Previous page
              </Link>
            )}
            <span className="text-muted">
              Page {page} of {pages}
            </span>
            {page < pages && (
              <Link className="underline" href={qs({ page: String(page + 1) })}>
                Next page
              </Link>
            )}
          </nav>
        )}
        <p className="mt-3 text-sm">
          <a className="text-recent underline" href="/api/research/export?dataset=exchanges">
            Download all exchanges as CSV
          </a>
        </p>
      </Section>
    </div>
  );
}
