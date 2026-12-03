import Link from "next/link";
import { Bars, MultiLine } from "@/components/SimpleCharts";
import { NotConfigured, PageHeader, Panel, Section } from "@/components/ui";
import { PROVIDER_LABEL, STATUS_LABEL, STATUS_ORDER, formatBps, formatInt, formatPct } from "@/lib/format";
import { getAvailabilityHistory, getDistribution, getMetadataTrend, getMonthlyTop, getRegions, getYoY } from "@/lib/queries";
import { withDb } from "@/lib/server";

export const dynamic = "force-dynamic";
export const metadata = { title: "Research" };

const day = (v: unknown) => new Date(v as string).toISOString().slice(0, 10);

export default async function ResearchPage() {
  const data = await withDb(async (db) => {
    const [yoy, monthly, nets, capPdb, capIxf, avail, dist, regions] = await Promise.all([
      getYoY(db),
      getMonthlyTop(db),
      getMetadataTrend(db, "peeringdb_member_asn_count"),
      getMetadataTrend(db, "peeringdb_provisioned_capacity_bps"),
      getMetadataTrend(db, "ixf_provisioned_capacity_bps"),
      getAvailabilityHistory(db),
      getDistribution(db),
      getRegions(db),
    ]);
    return { yoy, monthly, nets, capPdb, capIxf, avail, dist, regions };
  });
  if (!data) return <NotConfigured />;
  const { yoy, monthly, nets, capPdb, capIxf, avail, dist, regions } = data;

  const monthNames = [...new Set(monthly.map((m) => String(m.name)))];
  const monthMap = new Map<string, Record<string, unknown>>();
  for (const m of monthly) {
    const x = day(m.month).slice(0, 7);
    const row = monthMap.get(x) ?? { x };
    row[String(m.name)] = m.thr === null ? null : Number(m.thr);
    monthMap.set(x, row);
  }
  const availRows = new Map<string, Record<string, unknown>>();
  for (const a of avail) {
    const x = day(a.day);
    const row = availRows.get(x) ?? { x };
    row[STATUS_LABEL[String(a.status)]] = Number(a.n);
    availRows.set(x, row);
  }
  const top = dist.rows.slice(0, 20);
  const top5 = dist.rows[Math.min(4, dist.rows.length - 1)]?.cumulative ?? null;
  const top10 = dist.rows[Math.min(9, dist.rows.length - 1)]?.cumulative ?? null;
  const firstObs = nets[0] ? day(nets[0].observed_on) : null;

  return (
    <div className="mx-auto max-w-[1300px]">
      <PageHeader
        title="Research"
        lede="Analyses built only from stored observations. Membership and capacity trends begin on the day this deployment first ingested them; traffic history reaches back as far as each exchange's own published archive (up to one year for IXP Manager and DE-CIX)."
      />

      <Section title="Long-term traffic growth" note="Mean of the last 30 daily averages vs the same 30 days a year earlier; only exchanges with at least 20 days in both windows.">
        <Panel className="overflow-x-auto">
          {yoy.length === 0 ? (
            <p className="p-5 text-sm text-muted">No exchange has enough coverage in both windows yet.</p>
          ) : (
            <table className="data">
              <thead><tr><th>Exchange</th><th>Source</th><th className="r">Last 30 days</th><th className="r">Year earlier</th><th className="r">Change</th><th className="r">Days covered</th></tr></thead>
              <tbody>
                {yoy.map((r) => (
                  <tr key={`${r.slug}-${r.provider}`}>
                    <td><Link className="hover:underline" href={`/exchanges/${r.slug}`}>{String(r.name)}</Link></td>
                    <td className="text-muted">{PROVIDER_LABEL[String(r.provider)]}</td>
                    <td className="r num">{formatBps(Number(r.recent))}</td>
                    <td className="r num">{formatBps(Number(r.prior))}</td>
                    <td className="r num">{`${Number(r.change) >= 0 ? "+" : ""}${formatPct(Number(r.change))}`}</td>
                    <td className="r num">{String(r.recent_days)} / {String(r.prior_days)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>
      </Section>

      <Section title="Monthly average throughput, largest monitored exchanges" note="Derived from daily aggregates; months with partial coverage are averages of the days observed.">
        <Panel className="p-4">
          <MultiLine data={[...monthMap.values()]} keys={monthNames} />
        </Panel>
      </Section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Traffic distribution among monitored exchanges" note={dist.rows.length ? `Top 5 carry ${formatPct(top5)}, top 10 ${formatPct(top10)} of current sample throughput` : undefined}>
          <Panel className="p-4">
            <Bars data={top.map((r) => ({ x: r.name, y: r.throughputBps }))} />
            <p className="mt-2 text-xs text-faint">Shares are of the {formatInt(dist.rows.length)} exchanges reporting now, not of all exchanges.</p>
          </Panel>
        </Section>
        <Section title="Data availability by region" note="Share of each region's exchanges reporting traffic now">
          <Panel className="p-4">
            <Bars unit="pct" data={regions.map((r) => ({ x: r.region, y: r.reportingNow / Math.max(1, r.exchanges) }))} />
          </Panel>
        </Section>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Connected networks over time" note={firstObs ? `Since ${firstObs}` : undefined}>
          <Panel className="p-4">
            <MultiLine unit="count" data={nets.map((n) => ({ x: day(n.observed_on), "Member ASN slots (PeeringDB)": Number(n.total) }))} keys={["Member ASN slots (PeeringDB)"]} />
            <p className="mt-2 text-xs text-faint">Sum over exchanges of distinct member ASNs; an ASN at two exchanges counts twice.</p>
          </Panel>
        </Section>
        <Section title="Provisioned capacity over time">
          <Panel className="p-4">
            <MultiLine
              data={[...new Set([...capPdb, ...capIxf].map((c) => day(c.observed_on)))].sort().map((x) => ({
                x,
                PeeringDB: Number(capPdb.find((c) => day(c.observed_on) === x)?.total ?? NaN) || null,
                "IX-F exports": Number(capIxf.find((c) => day(c.observed_on) === x)?.total ?? NaN) || null,
              }))}
              keys={["PeeringDB", "IX-F exports"]}
            />
            <p className="mt-2 text-xs text-faint">Sum of member port speeds. Capacity is not utilisation.</p>
          </Panel>
        </Section>
      </div>

      <Section title="Publicly observable exchanges over time" note="Daily count of exchanges by availability status">
        <Panel className="p-4">
          <MultiLine unit="count" data={[...availRows.values()]} keys={STATUS_ORDER.map((s) => STATUS_LABEL[s])} />
        </Panel>
      </Section>

      <Section title="Exports">
        <Panel className="p-4">
          <ul className="grid gap-2 text-sm sm:grid-cols-2">
            {[
              ["exchanges", "All exchanges with status, location, members and capacity"],
              ["ranking", "Current measured throughput ranking"],
              ["regions", "Regional coverage and traffic"],
              ["daily", "Daily aggregates per exchange and source (last 400 days)"],
              ["sources", "Data sources and their health"],
              ["availability", "Daily availability counts by region"],
            ].map(([k, label]) => (
              <li key={k}>
                <a className="text-recent underline" href={`/api/research/export?dataset=${k}`}>{label}</a> <span className="text-faint">CSV</span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-faint">
            Exports include PCH-derived fields, which are licensed CC BY-NC-SA 3.0 (attribution, non-commercial, share-alike). <Link className="underline" href="/methodology">Methodology</Link>
          </p>
        </Panel>
      </Section>
    </div>
  );
}
