import Link from "next/link";
import { notFound } from "next/navigation";
import { RangeTabs } from "@/components/RangeTabs";
import { TrafficChart } from "@/components/TrafficChart";
import { HealthBadge, NA, NotConfigured, Panel, Section, StatusBadge, When } from "@/components/ui";
import { PROVIDER_LABEL, STATUS_HELP, formatBps, formatInt, formatUtc } from "@/lib/format";
import { countryName } from "@/lib/geo/countries";
import { getExchange, getSeries, rangeOf } from "@/lib/queries";
import type { Range } from "@/lib/queries";
import { withDb } from "@/lib/server";

export const dynamic = "force-dynamic";

const METRIC_LABEL: Record<string, string> = {
  peeringdb_net_count: "Networks (PeeringDB net_count)",
  peeringdb_member_asn_count: "Member ASNs (PeeringDB)",
  ixf_member_asn_count: "Member ASNs (IX-F export)",
  ixpdb_participant_count: "Participants (IXPDB)",
  pch_reported_participants: "Participants (PCH, self-reported)",
  pch_reported_prefixes: "Prefixes (PCH, self-reported)",
  peeringdb_provisioned_capacity_bps: "Provisioned member-port capacity (PeeringDB)",
  ixf_provisioned_capacity_bps: "Provisioned member-port capacity (IX-F)",
  reported_all_time_peak_bps: "All-time peak (as published by the exchange)",
  manrs_participant: "MANRS participant (IXPDB)",
};

export default async function ExchangePage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const range = rangeOf(sp.range);
  const data = await withDb(async (db) => {
    const d = await getExchange(db, slug);
    if (!d) return { d: null, series: [] as Awaited<ReturnType<typeof getSeries>>, sourceId: null as string | null };
    const traffic = d.sources.filter((s) => s.kind === "traffic" && s.provider !== "pch" && Number(s.samples) > 0);
    const sourceId = (sp.source && (traffic.find((s) => s.id === sp.source)?.id as string | undefined)) || (traffic.sort((a, b) => Number(b.samples) - Number(a.samples))[0]?.id as string | undefined) || null;
    const series = sourceId ? await getSeries(db, Number(d.exchange.id), sourceId, range.id as Range) : [];
    return { d, series, sourceId };
  });
  if (!data) return <NotConfigured />;
  if (!data.d) notFound();
  const { d, series, sourceId } = data;
  const e = d.exchange as Record<string, string | number | null>;
  const src = d.sources.find((s) => s.id === sourceId);
  const mode = src?.provider === "decix" ? "aggregate" : "directional";
  const meta = d.metadata as Record<string, Record<string, unknown>>;
  const cap = meta.ixf_provisioned_capacity_bps ?? meta.peeringdb_provisioned_capacity_bps;
  const memberAsns = d.members.length;
  const cur = d.current as Record<string, unknown> | null;
  const observed = series.filter((p) => p.inbound !== null || p.total !== null);
  const peakIn = observed.length ? Math.max(...observed.map((p) => p.peakIn ?? p.inbound ?? 0)) : null;
  const peakOut = observed.length ? Math.max(...observed.map((p) => p.peakOut ?? p.outbound ?? 0)) : null;
  const peakTotal = observed.length ? Math.max(...observed.map((p) => p.peakTotal ?? p.total ?? 0)) : null;
  const officialStats = (e.url_stats as string) || (src?.endpoint as string) || null;

  const facts: [string, React.ReactNode][] = [
    ["Operator", e.operator_name ?? <NA />],
    ["Location", [e.city, countryName(e.country as string)].filter(Boolean).join(", ") || <NA />],
    ["Region", e.region ?? <NA />],
    ["Coordinates", e.latitude !== null ? `${Number(e.latitude).toFixed(3)}, ${Number(e.longitude).toFixed(3)} (${String(e.coord_source).replace(/_/g, " ")})` : <NA />],
    ["Website", e.website ? <a className="text-recent underline" href={String(e.website)} rel="noreferrer noopener" target="_blank">{String(e.website)}</a> : <NA />],
    ["Official statistics", officialStats ? <a className="break-all text-recent underline" href={officialStats} rel="noreferrer noopener" target="_blank">{officialStats}</a> : <NA />],
    ["Connected networks", meta.peeringdb_net_count ? formatInt(Number(meta.peeringdb_net_count.value_numeric)) : <NA />],
    ["Member ASNs", memberAsns ? formatInt(memberAsns) : <NA />],
    ["Provisioned capacity", cap ? `${formatBps(Number(cap.value_numeric))} (${cap.metric === "ixf_provisioned_capacity_bps" ? "IX-F" : "PeeringDB"}, ${formatUtc(cap.observed_on as string, false)})` : <NA />],
    ["Last successful update", <When key="lu" at={(e.latest_traffic_at as string) ?? null} />],
  ];

  return (
    <div className="mx-auto max-w-[1300px]">
      <nav className="mb-3 text-sm text-muted">
        <Link href="/exchanges" className="underline">
          Exchanges
        </Link>
      </nav>
      <header className="mb-6">
        <h1 className="font-cond text-[2.1rem] font-semibold leading-tight">{String(e.name)}</h1>
        {e.name_long && e.name_long !== e.name && <p className="text-muted">{String(e.name_long)}</p>}
        <p className="mt-2 flex flex-wrap items-center gap-3 text-sm">
          <StatusBadge status={String(e.status)} />
          <span className="text-muted">{e.status_reason ? String(e.status_reason) : STATUS_HELP[String(e.status)]}</span>
        </p>
      </header>

      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <div className="min-w-0">
          <Section title="Current traffic">
            <Panel className="grid grid-cols-2 gap-4 p-4 sm:grid-cols-4">
              {[
                ["Inbound", cur?.inbound_bps],
                ["Outbound", cur?.outbound_bps],
                ["Aggregate (published)", cur?.total_bps],
              ].map(([label, v]) => (
                <div key={String(label)}>
                  <p className="text-sm text-muted">{String(label)}</p>
                  <p className="num text-2xl">{v === null || v === undefined ? <NA /> : formatBps(Number(v))}</p>
                </div>
              ))}
              <div>
                <p className="text-sm text-muted">Sample time</p>
                <p className="text-sm">{cur ? formatUtc(cur.ts as string) : <NA />}</p>
                {cur && <p className="text-xs text-faint">{PROVIDER_LABEL[String(cur.provider)]}</p>}
              </div>
            </Panel>
          </Section>

          <Section
            title="Traffic history"
            note={src ? <>Source: {String(src.name)}</> : undefined}
          >
            {d.sources.filter((s) => s.kind === "traffic" && s.provider !== "pch").length === 0 ? (
              <Panel className="p-5 text-sm text-muted">
                No public machine-readable traffic feed has been found for this exchange, so there is no traffic history. GIXO will not estimate one.
              </Panel>
            ) : (
              <Panel className="p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                  <RangeTabs current={range.id} hrefFor={(r) => `/exchanges/${slug}?range=${r}${sourceId ? `&source=${encodeURIComponent(String(sourceId))}` : ""}`} />
                  <div className="flex gap-4 text-sm">
                    {mode === "directional" ? (
                      <>
                        <span className="flex items-center gap-1.5"><span className="inline-block h-0.5 w-4 bg-inbound" />Inbound</span>
                        <span className="flex items-center gap-1.5"><span className="inline-block h-0.5 w-4 bg-outbound" />Outbound</span>
                      </>
                    ) : (
                      <span className="text-muted">Aggregate only: the source does not publish direction</span>
                    )}
                  </div>
                </div>
                <TrafficChart data={series} mode={mode} spanSeconds={range.seconds} />
                <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                  <div><dt className="text-muted">Peak inbound ({range.id})</dt><dd className="num">{mode === "directional" && peakIn ? formatBps(peakIn) : <NA />}</dd></div>
                  <div><dt className="text-muted">Peak outbound ({range.id})</dt><dd className="num">{mode === "directional" && peakOut ? formatBps(peakOut) : <NA />}</dd></div>
                  <div><dt className="text-muted">Peak aggregate ({range.id})</dt><dd className="num">{mode === "aggregate" && peakTotal ? formatBps(peakTotal) : <NA />}</dd></div>
                  <div><dt className="text-muted">Buckets with data</dt><dd className="num">{formatInt(observed.length)} of {formatInt(series.length)}</dd></div>
                </dl>
                {d.sources.filter((s) => s.kind === "traffic" && s.provider !== "pch").length > 1 && (
                  <p className="mt-3 text-sm text-muted">
                    Other feeds:{" "}
                    {d.sources
                      .filter((s) => s.kind === "traffic" && s.provider !== "pch" && s.id !== sourceId)
                      .map((s) => (
                        <Link key={String(s.id)} className="mr-3 underline" href={`/exchanges/${slug}?range=${range.id}&source=${encodeURIComponent(String(s.id))}`}>
                          {String(s.name)}
                        </Link>
                      ))}
                  </p>
                )}
              </Panel>
            )}
          </Section>

          <Section title="Historical data availability">
            <Panel className="overflow-x-auto">
              {d.history.length === 0 ? (
                <p className="p-5 text-sm text-muted">No traffic observations stored.</p>
              ) : (
                <table className="data">
                  <thead>
                    <tr><th>Provider</th><th>Type</th><th>First</th><th>Latest</th><th className="r">Samples</th><th>Resolutions</th><th>Notes</th></tr>
                  </thead>
                  <tbody>
                    {d.history.map((h) => (
                      <tr key={String(h.source_id)}>
                        <td>{PROVIDER_LABEL[String(h.provider)] ?? String(h.provider)}</td>
                        <td className="text-muted">{String(h.measurement_type).replace(/_/g, " ")}</td>
                        <td>{formatUtc(h.first as string, false)}</td>
                        <td>{formatUtc(h.last as string)}</td>
                        <td className="r num">{formatInt(Number(h.n))}</td>
                        <td className="text-muted">{(h.intervals as number[]).map((i) => (i === 0 ? "snapshot" : i >= 86400 ? "1 day" : i >= 3600 ? `${i / 3600} h` : `${i / 60} min`)).join(", ")}</td>
                        <td className="text-muted">{h.flagged ? "Peak exceeds provisioned capacity; excluded from status and rankings" : ""}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Panel>
          </Section>

          <Section title="Members" note={`${formatInt(memberAsns)} ASNs from PeeringDB and IX-F exports; speeds are provisioned port capacity`}>
            <Panel className="max-h-[28rem] overflow-auto">
              {memberAsns === 0 ? (
                <p className="p-5 text-sm text-muted">No membership data published.</p>
              ) : (
                <table className="data">
                  <thead className="sticky top-0 bg-panel">
                    <tr><th>ASN</th><th>Network</th><th className="r">Port speed (IX-F)</th><th className="r">Port speed (PeeringDB)</th><th>Listed by</th></tr>
                  </thead>
                  <tbody>
                    {d.members.map((m) => (
                      <tr key={String(m.asn)}>
                        <td className="num"><Link className="hover:underline" href={`/networks/${m.asn}`}>AS{String(m.asn)}</Link></td>
                        <td>{(m.name as string) ?? <NA />}</td>
                        <td className="r num">{m.ixf_speed ? formatBps(Number(m.ixf_speed)) : <NA />}</td>
                        <td className="r num">{m.pdb_speed ? formatBps(Number(m.pdb_speed)) : <NA />}</td>
                        <td className="text-muted">{(m.providers as string[]).map((p) => PROVIDER_LABEL[p] ?? p).join(", ")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Panel>
          </Section>
        </div>

        <aside className="min-w-0 space-y-6">
          <Panel className="p-4">
            <h2 className="mb-2 font-cond text-lg font-semibold">Profile</h2>
            <dl className="space-y-2 text-sm">
              {facts.map(([k, v]) => (
                <div key={k}>
                  <dt className="text-muted">{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          </Panel>
          <Panel className="p-4">
            <h2 className="mb-2 font-cond text-lg font-semibold">Sources</h2>
            <ul className="space-y-3 text-sm">
              {d.sources.map((s) => (
                <li key={String(s.id)}>
                  <Link className="hover:underline" href={`/sources/view?id=${encodeURIComponent(String(s.id))}`}>{String(s.name)}</Link>
                  <div className="mt-0.5 flex flex-wrap gap-3 text-xs text-muted">
                    <HealthBadge health={String(s.health)} />
                    <span>last success <When at={s.last_success_at as string} /></span>
                  </div>
                </li>
              ))}
            </ul>
            <h3 className="mb-1 mt-4 text-sm font-semibold">Identifiers</h3>
            <ul className="space-y-1 text-xs text-muted">
              {d.refs.map((r) => (
                <li key={`${r.provider}:${r.external_id}`}>
                  {PROVIDER_LABEL[String(r.provider)] ?? String(r.provider)} {String(r.external_id)} — {String(r.match_method).replace(/_/g, " ")}
                </li>
              ))}
            </ul>
          </Panel>
          <Panel className="p-4">
            <h2 className="mb-2 font-cond text-lg font-semibold">Recorded metadata</h2>
            <dl className="space-y-2 text-sm">
              {Object.entries(meta).map(([k, m]) => (
                <div key={k}>
                  <dt className="text-muted">{METRIC_LABEL[k] ?? k}</dt>
                  <dd className="num">
                    {m.value_numeric !== null && m.value_numeric !== undefined ? (k.endsWith("_bps") ? formatBps(Number(m.value_numeric)) : formatInt(Number(m.value_numeric))) : String(m.value_text)}
                    <span className="ml-2 text-xs text-faint">{formatUtc(m.observed_on as string, false)}</span>
                  </dd>
                </div>
              ))}
            </dl>
          </Panel>
          {d.locations.length > 0 && (
            <Panel className="p-4">
              <h2 className="mb-2 font-cond text-lg font-semibold">Facilities</h2>
              <ul className="space-y-1 text-sm">
                {d.locations.map((l) => (
                  <li key={String(l.facility_pdb_id)}>
                    {String(l.name)} <span className="text-faint">{String(l.city ?? "")}</span>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </aside>
      </div>
    </div>
  );
}
