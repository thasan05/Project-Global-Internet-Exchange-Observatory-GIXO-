/**
 * Network stub for integration tests. Response bodies reuse values observed in the Phase 1 audit
 * (scripts/audit/*.json, 2026-12-01) and live responses inspected on 2026-12-03.
 *
 * NOW is the moment the recorded timestamps belong to. Code that takes a clock can be run at NOW with
 * `stubFetch`. The read queries use the database's own now(), so their tests use `stubFetchAt(at)`,
 * which moves the recorded timestamps instead: samples that were N minutes old at NOW are N minutes
 * old at `at`. Values never change, and the 2015/2016 samples stay where they are (they are old on purpose).
 */
export const NOW = new Date("2026-12-01T20:10:00Z");
// INEX LAN1 grapher rows (audit-deep.json → inexPeriods.weekSample), newest last.
const INEX_ROWS = [
  [1796155287, 860690528264, 860765277696, 860690528264, 860765277696],
  [1796154987, 847998526152, 847838768712, 847998526152, 847838768712],
  [1796154900, 855337735488, 855334982040, 873306144560, 873687780208],
];
// exchange7 grapher: newest sample 1455174216 (2016-02-11) per audit-report.json.
const STALE_ROWS = [[1455174216, 1000, 2000, 1000, 2000]];

function routes(url: string, shiftSeconds: number): { status: number; body: unknown; ct?: string } {
  const u = new URL(url);
  const shifted = (iso: string) => new Date(Date.parse(iso) + shiftSeconds * 1000).toISOString();
  if (u.host === "www.peeringdb.com") {
    const ep = u.pathname.split("/").pop();
    if (ep === "ix")
      return { status: 200, body: { data: [
        { id: 1, org_id: 2, name: "Equinix Ashburn", aka: "", name_long: "Equinix Internet Exchange Ashburn", city: "Ashburn", country: "US", region_continent: "North America", website: "https://ix.equinix.com", url_stats: "https://ix.equinix.com/home/locations-and-traffic/#traffic", net_count: 348, status: "ok" },
        { id: 48, org_id: 3, name: "INEX LAN1", aka: "", name_long: "Internet Neutral Exchange Association", city: "Dublin", country: "IE", region_continent: "Europe", website: "https://www.inex.ie", url_stats: "https://www.inex.ie/ixp/statistics/ixp", net_count: 100, status: "ok" },
        { id: 31, org_id: 4, name: "DE-CIX Frankfurt", aka: "", name_long: "DE-CIX Frankfurt", city: "Frankfurt", country: "DE", region_continent: "Europe", website: "https://www.de-cix.net", url_stats: "", net_count: 1000, status: "ok" },
        { id: 900, org_id: 5, name: "Exchange7", aka: "", name_long: "", city: "Somewhere", country: "US", region_continent: "North America", website: "", url_stats: "https://ixp.exchange7.net/grapher/infrastructure?id=1&type=png&period=day", net_count: 3, status: "ok" },
        // PeeringDB's own sample record, published in its live data. It must never become an exchange.
        { id: 4095, org_id: 6, name: "PeeringDB Example IX", aka: "", name_long: "", city: "Example Town", country: "AQ", region_continent: "Antarctica", website: "", url_stats: "", net_count: 0, status: "ok" },
      ] } };
    if (ep === "fac") return { status: 200, body: { data: [{ id: 10, name: "Fac Dublin", city: "Dublin", country: "IE", latitude: 53.34, longitude: -6.26 }] } };
    if (ep === "ixfac") return { status: 200, body: { data: [{ ix_id: 48, fac_id: 10 }] } };
    if (ep === "netixlan") return { status: 200, body: { data: [
      { ix_id: 48, net_id: 7, asn: 1213, speed: 100000, is_rs_peer: true, operational: true },
      { ix_id: 48, net_id: 7, asn: 1213, speed: 100000, is_rs_peer: true, operational: true },
      { ix_id: 31, net_id: 8, asn: 3320, speed: 400000, is_rs_peer: false, operational: true },
    ] } };
    if (ep === "net") return { status: 200, body: { data: [{ id: 7, asn: 1213, name: "HEAnet", info_type: "Educational/Research" }, { id: 8, asn: 3320, name: "Deutsche Telekom", info_type: "NSP" }] } };
    if (ep === "org") return { status: 200, body: { data: [{ id: 2, name: "Equinix" }, { id: 3, name: "INEX" }, { id: 4, name: "DE-CIX Management GmbH" }] } };
  }
  if (u.host === "api.ixpdb.net") {
    if (u.pathname.endsWith("/provider/list"))
      return { status: 200, body: [
        { id: 70, pdb_id: 48, name: "INEX LAN1", city: "Dublin", country: "IE", apis: { ixfexport: "https://www.inex.ie/ixp/api/v4/member-export/ixf/1.0", traffic: "https://www.inex.ie/ixp/grapher/infrastructure?id=1&type=log&period=day" }, participant_count: 101, manrs: true, website: "https://www.inex.ie" },
        { id: 21, pdb_id: 0, name: "BCIX (BCIX Management GmbH)", city: "Berlin", country: "DE", apis: { ixfexport: "", traffic: "" }, participant_count: 143, manrs: true, website: "https://www.bcix.de" },
        { id: 0, pdb_id: 0, name: "", city: "", country: "", apis: { ixfexport: "", traffic: "" }, participant_count: 0 },
      ] };
    if (u.pathname.endsWith("/traffic/list"))
      return { status: 200, body: [
        { ixp: 70, url: "https://www.inex.ie/ixp/grapher/infrastructure?id=1&type=log&period=day" },
        { ixp: 202, url: "https://ixp.gabix.ga/grapher/infrastructure?id=2&type=log&period=day" },
      ] };
  }
  if (u.host === "www.pch.net")
    return { status: 200, body: [
      { id: "83", ctry: "Germany", cit: "Frankfurt", name: "DE-CIX Frankfurt", url: "https://www.de-cix.net", lat: "50.11", lon: "8.68", prts: "1078", prfs: "0", traf: "21284069804", avg: "15040593861", trgh: "7830723466", updt: shifted("2026-11-30T00:00:00Z").slice(0, 10) },
      { id: "2", ctry: "Argentina", cit: "Buenos Aires", name: "CABASE IXP Buenos Aires", url: "https://ixp.cabase.org.ar/ixp-buenos-aires.php", lat: "-34.57000", lon: "-58.42000", prts: "180", prfs: "93193", traf: "4000000000", avg: "2100000000", trgh: "1800000000", updt: "2015-02-15" },
    ] };
  if (u.host === "www.inex.ie" && u.pathname.includes("grapher")) return { status: 200, body: INEX_ROWS.map(([t, ...values]) => [t + shiftSeconds, ...values]) };
  if (u.host === "www.inex.ie" && u.pathname.includes("member-export"))
    return { status: 200, body: { version: "1.0", timestamp: shifted("2026-12-01T19:00:00Z"), ixp_list: [{ ixp_id: 1, peeringdb_id: 48, shortname: "INEX LAN1" }], member_list: [{ asnum: 1213, name: "HEAnet", connection_list: [{ ixp_id: 1, state: "active", if_list: [{ if_speed: 100000 }, { if_speed: 100000 }] }] }] } };
  if (u.host === "ixp.gabix.ga") return { status: 403, body: "Forbidden", ct: "text/html" };
  if (u.host === "ixp.exchange7.net") return { status: 200, body: STALE_ROWS };
  if (u.host === "www.de-cix.net") {
    if (u.pathname === "/en/locations") return { status: 200, body: '<a href="/en/locations/frankfurt">Frankfurt</a><a href="/en/locations/nowhere-city">X</a>', ct: "text/html" };
    if (u.pathname === "/en/locations/frankfurt/statistics") return { status: 200, body: '<div data-traffic-url="/api/traffic/FRA/2days"></div>', ct: "text/html" };
    if (u.pathname.startsWith("/en/locations/")) return { status: 404, body: "nf", ct: "text/html" };
    if (u.pathname.startsWith("/api/traffic/FRA"))
      return { status: 200, body: { meta: { "all-time-peak": 22297595572415, current: 20315448903030 }, traffic: [{ clock: 1796154600000 + shiftSeconds * 1000, value: 20379376305270 }, { clock: 1796154900000 + shiftSeconds * 1000, value: 20154973385759 }] } };
  }
  if (u.host === "pulse.internetsociety.org") return { status: 401, body: { detail: "Unauthorized" } };
  return { status: 404, body: "not stubbed", ct: "text/plain" };
}

export function stubFetchAt(at: Date): typeof fetch {
  const shiftSeconds = Math.round((at.getTime() - NOW.getTime()) / 1000);
  return (async (input: string | URL) => {
    const r = routes(String(input), shiftSeconds);
    const text = typeof r.body === "string" ? r.body : JSON.stringify(r.body);
    return new Response(text, { status: r.status, headers: { "content-type": r.ct ?? "application/json" } });
  }) as typeof fetch;
}

export const stubFetch = stubFetchAt(NOW);

