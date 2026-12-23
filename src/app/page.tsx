import Link from "next/link";
import { CoverageRibbon } from "@/components/CoverageRibbon";
import { NA, NotConfigured, Panel, Section, When } from "@/components/ui";
import { WorldMap } from "@/components/WorldMap";
import { PROVIDER_LABEL, formatBps, formatInt, formatUtc } from "@/lib/format";
import { getMapPoints, getOverview, getRanking, getRegions } from "@/lib/queries";
import { withDb } from "@/lib/server";

export const dynamic = "force-dynamic";

export default async function OverviewPage() {
  const data = await withDb(async (db) => {
    const [overview, map, ranking, regions] = await Promise.all([getOverview(db), getMapPoints(db), getRanking(db, 10), getRegions(db)]);
    return { overview, map, ranking, regions };
  });
  if (!data) return <NotConfigured />;
  const { overview: o, map, ranking, regions } = data;
  const live = o.statusCounts.LIVE ?? 0;
  const cur = o.current;
  const reporting = cur.directionalExchanges + cur.aggregateOnlyExchanges;

  const ledger = [
    {
      metric: "Discovered exchanges",
      value: formatInt(o.totalExchanges),
      at: o.lastJob?.finished_at ?? null,
      coverage: "Canonical records after merging PeeringDB, IXPDB and PCH by identifier (strict rules)",
      source: "PeeringDB, Euro-IX IXPDB, PCH",
    },
    {
      metric: "Exchanges with measured traffic",
      value: `${formatInt(o.monitoredEver)} (${formatInt(live)} live)`,
      at: cur.newestSample,
      coverage: "Ever stored a real time-series sample; live = sample in the last 30 minutes",
      source: "IXP Manager grapher, DE-CIX",
    },
    {
      metric: "Observed inbound, now",
      value: cur.inboundBps === null ? "N/A" : formatBps(cur.inboundBps),
      at: cur.oldestSample,
      coverage: `Sum over ${cur.directionalExchanges} exchanges with directional feeds`,
      source: "IXP Manager grapher",
    },
    {
      metric: "Observed outbound, now",
      value: cur.outboundBps === null ? "N/A" : formatBps(cur.outboundBps),
      at: cur.oldestSample,
      coverage: `Sum over ${cur.directionalExchanges} exchanges with directional feeds`,
      source: "IXP Manager grapher",
    },
    {
      metric: "Aggregate-only feeds, now",
      value: cur.aggregateOnlyBps === null ? "N/A" : formatBps(cur.aggregateOnlyBps),
      at: cur.oldestSample,
      coverage: `${cur.aggregateOnlyExchanges} exchanges publish one total; never split into in/out`,
      source: "DE-CIX",
    },
    {
      metric: "Connected networks",
      value: formatInt(o.members.networks),
      at: o.members.lastSeen,
      coverage: "PeeringDB network records present at one or more exchanges",
      source: "PeeringDB",
    },
    {
      metric: "Connected ASNs",
      value: formatInt(o.members.asns),
      at: o.members.lastSeen,
      coverage: `Distinct ASNs across ${formatInt(o.members.memberships)} exchange memberships`,
      source: "PeeringDB, IX-F exports",
    },
    {
      metric: "Data sources",
      value: `${formatInt(o.sources.total)} (${formatInt(o.sources.verified)} verified)`,
      at: o.sources.lastSuccess,
      coverage: "Directory, membership and traffic endpoints, each tested by the worker",
      source: "All providers",
    },
    {
      metric: "Healthy sources",
      value: `${formatInt(o.sources.healthy)} of ${formatInt(o.sources.total)}`,
      at: o.sources.lastSuccess,
      coverage: `${o.sources.trafficHealthy} of ${o.sources.trafficTotal} traffic feeds currently healthy`,
      source: "Source health monitor",
    },
  ];

  return (
    <div className="mx-auto max-w-[1400px]">
      <section className="mb-8">
        <h1 className="max-w-4xl font-cond text-[2.1rem] font-semibold leading-[1.15] sm:text-[2.5rem]">
          Of {formatInt(o.totalExchanges)} internet exchanges we can identify,{" "}
          {live > 0 ? `${formatInt(live)} publish traffic we can read right now.` : `${formatInt(o.monitoredEver)} have published traffic we could read.`}
        </h1>
        {live === 0 && o.lastTrafficJobAt && (
          <p className="mt-2 max-w-3xl">
            No figure counts as live at the moment. GIXO last read the traffic feeds <When at={o.lastTrafficJobAt} />, and a sample is called live only while it is under 30 minutes old.
          </p>
        )}
        <p className="mt-2 max-w-3xl text-muted">
          GIXO measures the public slice of the exchange ecosystem. The rest is mapped, counted and labelled for what it is: directory data without a traffic feed.
        </p>
        <div className="mt-6">
          <CoverageRibbon counts={o.statusCounts} total={o.totalExchanges} />
        </div>
      </section>

      <Panel className="mb-8 p-3 sm:p-4">
        <WorldMap points={map.points} compact />
        <div className="flex flex-wrap items-center justify-between gap-2 px-1 pt-2 text-sm text-muted">
          <span>
            Circle area follows current measured throughput. Dots are exchanges without a live feed. {formatInt(map.withoutCoordinates)} exchanges have no known coordinates and are not drawn.
          </span>
          <Link href="/map" className="text-recent underline">
            Explore the map
          </Link>
        </div>
      </Panel>

      <Section title="Headline measurements" note="Each value is computed from stored records at request time.">
        <Panel className="overflow-x-auto">
          <table className="data">
            <thead>
              <tr>
                <th>Metric</th>
                <th className="r">Value</th>
                <th>Measured</th>
                <th>Coverage</th>
                <th>Source</th>
              </tr>
            </thead>
            <tbody>
              {ledger.map((r) => (
                <tr key={r.metric}>
                  <td className="whitespace-nowrap">{r.metric}</td>
                  <td className="r num whitespace-nowrap text-[1.05rem]">{r.value === "N/A" ? <NA /> : r.value}</td>
                  <td>
                    <When at={r.at} />
                  </td>
                  <td className="min-w-[18rem] text-muted">{r.coverage}</td>
                  <td className="whitespace-nowrap text-muted">{r.source}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
        <p className="mt-3 max-w-4xl text-sm text-muted">
          These totals describe {formatInt(reporting)} exchanges that publish machine-readable traffic. They are not global internet traffic, and most of the
          world&apos;s exchanges — including several of the largest — do not publish an open feed, so they are absent here rather than counted as zero.
        </p>
      </Section>

      <div className="grid gap-8 xl:grid-cols-[1.25fr_1fr]">
        <Section title="Highest measured throughput, now" note={<Link className="text-recent underline" href="/exchanges#ranking">Full ranking</Link>}>
          <Panel className="overflow-x-auto">
            {ranking.length === 0 ? (
              <p className="p-5 text-sm text-muted">GIXO holds no sample from the last 30 minutes, so there is nothing current to rank. The feeds were last read <When at={o.lastTrafficJobAt} />.</p>
            ) : (
              <table className="data">
                <thead>
                  <tr>
                    <th>Exchange</th>
                    <th className="r">Inbound</th>
                    <th className="r">Outbound</th>
                    <th className="r">Throughput</th>
                    <th>Sample</th>
                  </tr>
                </thead>
                <tbody>
                  {ranking.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <Link href={`/exchanges/${r.slug}`} className="hover:underline">
                          {r.name}
                        </Link>
                        <span className="ml-2 text-xs text-faint">{r.country}</span>
                      </td>
                      <td className="r num">{r.inboundBps === null ? <NA /> : formatBps(r.inboundBps)}</td>
                      <td className="r num">{r.outboundBps === null ? <NA /> : formatBps(r.outboundBps)}</td>
                      <td className="r num">{formatBps(r.throughputBps)}</td>
                      <td className="text-muted" title={`${PROVIDER_LABEL[r.provider]} · ${formatUtc(r.ts)}`}>
                        <When at={r.ts} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Panel>
        </Section>
        <Section title="Coverage by region" note={<Link className="text-recent underline" href="/traffic#regions">Regional analytics</Link>}>
          <Panel className="overflow-x-auto">
            <table className="data">
              <thead>
                <tr>
                  <th>Region</th>
                  <th className="r">Exchanges</th>
                  <th className="r">Reporting now</th>
                  <th className="r">Throughput now</th>
                </tr>
              </thead>
              <tbody>
                {regions.map((r) => (
                  <tr key={r.region}>
                    <td>{r.region}</td>
                    <td className="r num">{formatInt(r.exchanges)}</td>
                    <td className="r num">
                      {formatInt(r.reportingNow)}
                      <span className="ml-1 text-faint">({((r.reportingNow / Math.max(r.exchanges, 1)) * 100).toFixed(1)}%)</span>
                    </td>
                    <td className="r num">{r.throughputBps === null ? <NA /> : formatBps(r.throughputBps)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>
        </Section>
      </div>
      <p className="text-sm text-faint">
        Last ingestion job: {o.lastJob ? `${o.lastJob.job_type}, ${o.lastJob.status}, ${formatUtc(o.lastJob.finished_at)}` : "none yet"}.{" "}
        <Link href="/health" className="underline">
          System health
        </Link>
      </p>
    </div>
  );
}
