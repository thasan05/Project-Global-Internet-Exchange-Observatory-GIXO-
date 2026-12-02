/**
 * End-to-end run of every job against a real PostgreSQL (PGlite) with a stubbed network.
 * Response bodies reuse values observed in the Phase 1 audit (scripts/audit/*.json, 2026-12-01)
 * and in live responses inspected on 2026-12-03; recorded full fixtures are tested in fixtures.test.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HttpClient } from "../src/lib/ingestion/http";
import { runJob } from "../src/lib/ingestion/runner";
import { createTestDb } from "./helpers/pglite";

const NOW = new Date("2026-12-01T20:10:00Z");
// INEX LAN1 grapher rows (audit-deep.json → inexPeriods.weekSample), newest last.
const INEX_ROWS = [
  [1796155287, 860690528264, 860765277696, 860690528264, 860765277696],
  [1796154987, 847998526152, 847838768712, 847998526152, 847838768712],
  [1796154900, 855337735488, 855334982040, 873306144560, 873687780208],
];
// exchange7 grapher: newest sample 1455174216 (2016-02-11) per audit-report.json.
const STALE_ROWS = [[1455174216, 1000, 2000, 1000, 2000]];

function routes(url: string): { status: number; body: unknown; ct?: string } {
  const u = new URL(url);
  if (u.host === "www.peeringdb.com") {
    const ep = u.pathname.split("/").pop();
    if (ep === "ix")
      return { status: 200, body: { data: [
        { id: 1, org_id: 2, name: "Equinix Ashburn", aka: "", name_long: "Equinix Internet Exchange Ashburn", city: "Ashburn", country: "US", region_continent: "North America", website: "https://ix.equinix.com", url_stats: "https://ix.equinix.com/home/locations-and-traffic/#traffic", net_count: 348, status: "ok" },
        { id: 48, org_id: 3, name: "INEX LAN1", aka: "", name_long: "Internet Neutral Exchange Association", city: "Dublin", country: "IE", region_continent: "Europe", website: "https://www.inex.ie", url_stats: "https://www.inex.ie/ixp/statistics/ixp", net_count: 100, status: "ok" },
        { id: 31, org_id: 4, name: "DE-CIX Frankfurt", aka: "", name_long: "DE-CIX Frankfurt", city: "Frankfurt", country: "DE", region_continent: "Europe", website: "https://www.de-cix.net", url_stats: "", net_count: 1000, status: "ok" },
        { id: 900, org_id: 5, name: "Exchange7", aka: "", name_long: "", city: "Somewhere", country: "US", region_continent: "North America", website: "", url_stats: "https://ixp.exchange7.net/grapher/infrastructure?id=1&type=png&period=day", net_count: 3, status: "ok" },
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
      { id: "83", ctry: "Germany", cit: "Frankfurt", name: "DE-CIX Frankfurt", url: "https://www.de-cix.net", lat: "50.11", lon: "8.68", prts: "1078", prfs: "0", traf: "21284069804", avg: "15040593861", trgh: "7830723466", updt: "2026-11-30" },
      { id: "2", ctry: "Argentina", cit: "Buenos Aires", name: "CABASE IXP Buenos Aires", url: "https://ixp.cabase.org.ar/ixp-buenos-aires.php", lat: "-34.57000", lon: "-58.42000", prts: "180", prfs: "93193", traf: "4000000000", avg: "2100000000", trgh: "1800000000", updt: "2015-02-15" },
    ] };
  if (u.host === "www.inex.ie" && u.pathname.includes("grapher")) return { status: 200, body: INEX_ROWS };
  if (u.host === "www.inex.ie" && u.pathname.includes("member-export"))
    return { status: 200, body: { version: "1.0", timestamp: "2026-12-01T19:00:00Z", ixp_list: [{ ixp_id: 1, peeringdb_id: 48, shortname: "INEX LAN1" }], member_list: [{ asnum: 1213, name: "HEAnet", connection_list: [{ ixp_id: 1, state: "active", if_list: [{ if_speed: 100000 }, { if_speed: 100000 }] }] }] } };
  if (u.host === "ixp.gabix.ga") return { status: 403, body: "Forbidden", ct: "text/html" };
  if (u.host === "ixp.exchange7.net") return { status: 200, body: STALE_ROWS };
  if (u.host === "www.de-cix.net") {
    if (u.pathname === "/en/locations") return { status: 200, body: '<a href="/en/locations/frankfurt">Frankfurt</a><a href="/en/locations/nowhere-city">X</a>', ct: "text/html" };
    if (u.pathname === "/en/locations/frankfurt/statistics") return { status: 200, body: '<div data-traffic-url="/api/traffic/FRA/2days"></div>', ct: "text/html" };
    if (u.pathname.startsWith("/en/locations/")) return { status: 404, body: "nf", ct: "text/html" };
    if (u.pathname.startsWith("/api/traffic/FRA"))
      return { status: 200, body: { meta: { "all-time-peak": 22297595572415, current: 20315448903030 }, traffic: [{ clock: 1796154600000, value: 20379376305270 }, { clock: 1796154900000, value: 20154973385759 }] } };
  }
  if (u.host === "pulse.internetsociety.org") return { status: 401, body: { detail: "Unauthorized" } };
  return { status: 404, body: "not stubbed", ct: "text/plain" };
}

const stubFetch = (async (input: string | URL) => {
  const r = routes(String(input));
  const text = typeof r.body === "string" ? r.body : JSON.stringify(r.body);
  return new Response(text, { status: r.status, headers: { "content-type": r.ct ?? "application/json" } });
}) as typeof fetch;

describe("ingestion runner (integration)", () => {
  let db: Awaited<ReturnType<typeof createTestDb>>;
  beforeAll(async () => {
    db = await createTestDb();
  });
  afterAll(async () => db.close());
  const http = () => new HttpClient({ fetchImpl: stubFetch, sleep: async () => undefined, defaultHostSpacingMs: 0 });

  it("directory job builds canonical exchanges and registers discovered sources", async () => {
    const s = await runJob(db, "directory", { env: {}, now: () => NOW, http: http(), trigger: "test" });
    expect(s.sources.ok).toBeGreaterThanOrEqual(4);
    const ex = await db.query<{ n: number }>("select count(*)::int as n from exchanges");
    // 4 PeeringDB IXs; IXPDB INEX merges via pdb_id; BCIX is new; PCH DE-CIX merges by name+country+city; CABASE is new.
    expect(ex.rows[0].n).toBe(6);
    const fra = await db.query<{ provider: string; match_method: string }>(
      "select provider, match_method from exchange_source_refs r join exchanges e on e.id=r.exchange_id where e.name='DE-CIX Frankfurt' order by provider",
    );
    expect(fra.rows).toEqual(expect.arrayContaining([{ provider: "pch", match_method: "name_country_city" }, { provider: "decix", match_method: "decix_name" }]));
    const srcs = await db.query<{ id: string; verification: string; health: string }>("select id, verification, health from data_sources order by id");
    const byId = Object.fromEntries(srcs.rows.map((r) => [r.id, r]));
    expect(byId["isoc_pulse:ixp_stats"].verification).toBe("auth_required");
    expect(byId["decix:FRA"]).toBeDefined();
    expect(Object.keys(byId).some((k) => k.startsWith("ixp_manager:www.inex.ie"))).toBe(true);
    // PeeringDB url_stats pointing at a grapher PNG is converted into a JSON log source.
    expect(Object.keys(byId)).toContain("ixp_manager:ixp.exchange7.net/grapher/infrastructure?id=1");
    // IX-F members and capacity.
    const cap = await db.query<{ value_numeric: number }>("select value_numeric from exchange_metadata where metric='ixf_provisioned_capacity_bps'");
    expect(cap.rows[0].value_numeric).toBe(200_000_000_000);
    // INEX coordinates come from its facility.
    const inex = await db.query<{ latitude: number; coord_source: string; status: string }>("select latitude, coord_source, status from exchanges where name='INEX LAN1'");
    expect(inex.rows[0]).toMatchObject({ latitude: 53.34, coord_source: "peeringdb_facility_centroid", status: "METADATA_ONLY" });
    // CABASE's 2015 PCH snapshot is stored but HISTORICAL (never LIVE).
    // DE-CIX's PCH peak (21.3 Tbps) exceeds the 400 Gbps of ports this stub gives it, so it is flagged
    // implausible and ignored for status — the exchange stays METADATA_ONLY until real traffic arrives.
    const pchSnap = await db.query<{ name: string; status: string }>("select name, status from exchanges where name in ('CABASE IXP Buenos Aires','DE-CIX Frankfurt') order by name");
    expect(pchSnap.rows).toEqual([{ name: "CABASE IXP Buenos Aires", status: "HISTORICAL" }, { name: "DE-CIX Frankfurt", status: "METADATA_ONLY" }]);
    const flags = await db.query<{ quality_flags: string[] }>("select quality_flags from traffic_measurements t join exchanges e on e.id=t.exchange_id where e.name='DE-CIX Frankfurt' and t.source_id='pch:directory'");
    expect(flags.rows[0].quality_flags).toEqual(["exceeds_provisioned_capacity"]);
  });

  it("traffic job stores real directional and aggregate samples, never splitting or summing", async () => {
    const s = await runJob(db, "traffic", { env: {}, now: () => NOW, http: http(), trigger: "test" });
    expect(s.failures.map((f) => f.sourceId)).toContain("ixp_manager:ixp.gabix.ga/grapher/infrastructure?id=2");
    const inex = await db.query<{ inbound_bps: number; outbound_bps: number; total_bps: number | null; ts: Date }>(
      "select inbound_bps, outbound_bps, total_bps, ts from traffic_measurements t join exchanges e on e.id=t.exchange_id where e.name='INEX LAN1' order by ts desc limit 1",
    );
    expect(inex.rows[0]).toMatchObject({ inbound_bps: 860690528264, outbound_bps: 860765277696, total_bps: null });
    const fra = await db.query<{ inbound_bps: number | null; total_bps: number; measurement_type: string }>(
      "select inbound_bps, total_bps, measurement_type from traffic_measurements where source_id='decix:FRA' order by ts desc limit 1",
    );
    expect(fra.rows[0]).toEqual({ inbound_bps: null, total_bps: 20154973385759, measurement_type: "measured_aggregate" });
    const st = await db.query<{ name: string; status: string }>("select name, status from exchanges where name in ('INEX LAN1','DE-CIX Frankfurt','Exchange7') order by name");
    expect(st.rows).toEqual([
      { name: "DE-CIX Frankfurt", status: "LIVE" },
      { name: "Exchange7", status: "HISTORICAL" },
      { name: "INEX LAN1", status: "LIVE" },
    ]);
    const stale = await db.query<{ health: string }>("select health from data_sources where id like 'ixp_manager:ixp.exchange7.net%'");
    expect(stale.rows[0].health).toBe("stale");
    const gabix = await db.query<{ health: string; verification: string; last_http_status: number }>("select health, verification, last_http_status from data_sources where id like 'ixp_manager:ixp.gabix.ga%'");
    expect(gabix.rows[0]).toEqual({ health: "restricted", verification: "restricted", last_http_status: 403 });
  });

  it("re-running is idempotent (no duplicate measurements)", async () => {
    const before = await db.query<{ n: number }>("select count(*)::int as n from traffic_measurements");
    await runJob(db, "traffic", { env: {}, now: () => NOW, http: http(), trigger: "test" });
    const after = await db.query<{ n: number }>("select count(*)::int as n from traffic_measurements");
    expect(after.rows[0].n).toBe(before.rows[0].n);
  });

  it("builds daily aggregates from the finest resolution only", async () => {
    const d = await db.query<{ sample_count: number; finest_interval_seconds: number; avg_inbound_bps: number }>(
      "select sample_count, finest_interval_seconds, avg_inbound_bps from daily_aggregates a join exchanges e on e.id=a.exchange_id where e.name='INEX LAN1'",
    );
    expect(d.rows[0].finest_interval_seconds).toBe(300);
    expect(d.rows[0].sample_count).toBe(3);
    expect(d.rows[0].avg_inbound_bps).toBe(Math.round((860690528264 + 847998526152 + 855337735488) / 3));
  });

  it("logs every job and source outcome", async () => {
    const jobs = await db.query<{ status: string }>("select status from ingestion_jobs order by id");
    expect(jobs.rows.length).toBe(3);
    const errs = await db.query<{ n: number }>("select count(*)::int as n from ingestion_logs where level='error'");
    expect(errs.rows[0].n).toBeGreaterThan(0);
  });
});
