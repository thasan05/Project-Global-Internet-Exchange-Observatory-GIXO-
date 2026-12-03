import Link from "next/link";
import { RangeTabs } from "@/components/RangeTabs";
import { ReportingBar, TrafficChart } from "@/components/TrafficChart";
import { NA, NotConfigured, PageHeader, Panel, Section } from "@/components/ui";
import { PROVIDER_LABEL, formatBps, formatInt, formatPct } from "@/lib/format";
import { REGIONS } from "@/lib/geo/countries";
import { getPeriodComparison, getRegions, getSampleSeries, rangeOf } from "@/lib/queries";
import type { Range } from "@/lib/queries";
import { withDb } from "@/lib/server";

export const dynamic = "force-dynamic";
export const metadata = { title: "Traffic analytics" };

export default async function TrafficPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const range = rangeOf(sp.range);
  const region = sp.region && (REGIONS as readonly string[]).includes(sp.region) ? sp.region : undefined;
  const cmpDays = sp.compare === "30" ? 30 : 7;
  const data = await withDb(async (db) => {
    const [series, regions, cmp] = await Promise.all([getSampleSeries(db, range.id as Range, region), getRegions(db), getPeriodComparison(db, cmpDays)]);
    return { series, regions, cmp };
  });
  if (!data) return <NotConfigured />;
  const { series, regions, cmp } = data;
  const href = (patch: Record<string, string | undefined>) => {
    const u = new URLSearchParams();
    for (const [k, v] of Object.entries({ range: range.id, region, compare: String(cmpDays), ...patch })) if (v) u.set(k, v);
    return `/traffic?${u.toString()}`;
  };
  const reportingMax = Math.max(0, ...series.map((s) => s.reporting));
  const withData = series.filter((s) => s.reporting > 0);
  const peak = withData.length ? Math.max(...withData.map((s) => s.throughput ?? 0)) : null;

  return (
    <div className="mx-auto max-w-[1400px]">
      <PageHeader
        title="Traffic analytics"
        lede="Observed traffic across the monitored sample: exchanges that publish machine-readable statistics. Each bucket sums only the exchanges that actually reported in it, so the total moves when coverage moves. The lower strip shows how many exchanges reported."
      />

      <Section title={`Monitored sample, ${range.label}${region ? `, ${region}` : ""}`}>
        <Panel className="p-4">
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <RangeTabs current={range.id} hrefFor={(r) => href({ range: r })} />
            <div className="flex flex-wrap gap-1 text-sm">
              <Link href={href({ region: undefined })} className={`rounded px-2 py-1 ${!region ? "bg-panel-2" : "text-muted hover:text-ink"}`}>All regions</Link>
              {REGIONS.map((r) => (
                <Link key={r} href={href({ region: r })} className={`rounded px-2 py-1 ${region === r ? "bg-panel-2" : "text-muted hover:text-ink"}`}>{r}</Link>
              ))}
            </div>
          </div>
          <TrafficChart data={series} mode="sample" spanSeconds={range.seconds} />
          <ReportingBar data={series} />
          <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            <div><dt className="text-muted">Highest bucket</dt><dd className="num">{peak ? formatBps(peak) : <NA />}</dd></div>
            <div><dt className="text-muted">Most exchanges reporting</dt><dd className="num">{formatInt(reportingMax)}</dd></div>
            <div><dt className="text-muted">Buckets with data</dt><dd className="num">{formatInt(withData.length)} of {formatInt(series.length)}</dd></div>
            <div><dt className="text-muted">Bucket size</dt><dd className="num">{range.bucket >= 86400 ? "1 day" : range.bucket >= 3600 ? `${range.bucket / 3600} h` : `${range.bucket / 60} min`}</dd></div>
          </dl>
          <p className="mt-3 text-xs text-faint">
            Throughput is the source-published aggregate for aggregate-only feeds (DE-CIX) and max(inbound, outbound) for directional feeds. Inbound and outbound lines include directional feeds only.
          </p>
        </Panel>
      </Section>

      <Section
        title={`Last ${cmpDays} days compared with the ${cmpDays} days before`}
        note={
          <span className="flex gap-2">
            <Link className={cmpDays === 7 ? "text-ink" : "underline"} href={href({ compare: "7" })}>Weekly</Link>
            <Link className={cmpDays === 30 ? "text-ink" : "underline"} href={href({ compare: "30" })}>Monthly</Link>
          </span>
        }
      >
        <Panel className="overflow-x-auto">
          {cmp.length === 0 ? (
            <p className="p-5 text-sm text-muted">No daily aggregates in this window yet.</p>
          ) : (
            <table className="data">
              <thead>
                <tr><th>Exchange</th><th>Source</th><th className="r">Avg inbound</th><th className="r">Avg outbound</th><th className="r">Avg throughput</th><th className="r">Peak</th><th className="r">Days</th><th className="r">Previous period</th><th className="r">Change</th></tr>
              </thead>
              <tbody>
                {cmp.map((r) => (
                  <tr key={`${r.slug}-${r.provider}`}>
                    <td><Link className="hover:underline" href={`/exchanges/${r.slug}`}>{String(r.name)}</Link></td>
                    <td className="text-muted">{PROVIDER_LABEL[String(r.provider)]}</td>
                    <td className="r num">{r.i === null ? <NA /> : formatBps(Number(r.i))}</td>
                    <td className="r num">{r.o === null ? <NA /> : formatBps(Number(r.o))}</td>
                    <td className="r num">{r.thr === null ? <NA /> : formatBps(Number(r.thr))}</td>
                    <td className="r num">{r.peak === null ? <NA /> : formatBps(Number(r.peak))}</td>
                    <td className="r num">{String(r.days)}</td>
                    <td className="r num">{r.prev_thr === null ? <NA /> : formatBps(Number(r.prev_thr))}</td>
                    <td className="r num" title="Shown only when both periods have at least 70% of days covered">
                      {r.change === null ? <NA /> : `${Number(r.change) >= 0 ? "+" : ""}${formatPct(Number(r.change))}`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>
      </Section>

      <Section title="Regional analytics" note="Coverage is shown beside traffic: unmonitored exchanges are not counted as zero.">
        <span id="regions" />
        <Panel className="overflow-x-auto">
          <table className="data">
            <thead>
              <tr><th>Region</th><th className="r">Exchanges</th><th className="r">Ever measured</th><th className="r">Reporting now</th><th className="r">Coverage now</th><th className="r">Inbound now</th><th className="r">Outbound now</th><th className="r">Throughput now</th><th className="r">Member ASNs</th></tr>
            </thead>
            <tbody>
              {regions.map((r) => (
                <tr key={r.region}>
                  <td>{r.region}</td>
                  <td className="r num">{formatInt(r.exchanges)}</td>
                  <td className="r num">{formatInt(r.monitoredEver)}</td>
                  <td className="r num">{formatInt(r.reportingNow)}</td>
                  <td className="r num">{formatPct(r.reportingNow / Math.max(1, r.exchanges))}</td>
                  <td className="r num">{r.inboundBps === null ? <NA /> : formatBps(r.inboundBps)}</td>
                  <td className="r num">{r.outboundBps === null ? <NA /> : formatBps(r.outboundBps)}</td>
                  <td className="r num">{r.throughputBps === null ? <NA /> : formatBps(r.throughputBps)}</td>
                  <td className="r num">{r.asns === null ? <NA /> : formatInt(r.asns)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
        <p className="mt-2 text-sm">
          <a className="text-recent underline" href="/api/research/export?dataset=regions">Download regional table as CSV</a>
        </p>
      </Section>
    </div>
  );
}
