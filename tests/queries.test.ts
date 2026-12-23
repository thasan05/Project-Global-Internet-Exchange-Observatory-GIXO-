import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HttpClient } from "../src/lib/ingestion/http";
import { runJob } from "../src/lib/ingestion/runner";
import * as Q from "../src/lib/queries";
import { createTestDb } from "./helpers/pglite";
import { stubFetchAt } from "./helpers/stub";

/**
 * The read queries compare stored samples with the database's now(), which is real time. So the stubbed
 * samples are placed relative to real time (`ageMs` = how long ago the audit moment was), and the tests
 * give the same result on any date.
 */
async function ingestedDb(ageMs: number) {
  const db = await createTestDb();
  const fetchImpl = stubFetchAt(new Date(Date.now() - ageMs));
  const http = () => new HttpClient({ fetchImpl, sleep: async () => undefined, defaultHostSpacingMs: 0 });
  await runJob(db, "directory", { env: {}, http: http() });
  await runJob(db, "traffic", { env: {}, http: http() });
  return db;
}

describe("read queries", () => {
  let db: Awaited<ReturnType<typeof createTestDb>>;
  beforeAll(async () => {
    db = await ingestedDb(24 * 3600_000);
  });
  afterAll(async () => db.close());

  it("overview / map / ranking / lists execute and never invent current traffic", async () => {
    const o = await Q.getOverview(db);
    expect(o.totalExchanges).toBe(6);
    // The samples are a day old, so outside the 30-minute window: no current traffic, reported as null (N/A), not 0.
    expect(o.current.inboundBps).toBeNull();
    expect(o.current.throughputBps).toBeNull();
    expect(o.current.directionalExchanges).toBe(0);
    expect(await Q.getRanking(db)).toEqual([]);
    const m = await Q.getMapPoints(db);
    expect(m.points.length + m.withoutCoordinates).toBe(6);
    const l = await Q.listExchanges(db, { q: "inex", sort: "members" });
    expect(l.rows[0].name).toBe("INEX LAN1");
    expect(l.rows[0].memberAsns).toBe(1);
    expect((await Q.listExchanges(db, { status: "RECENT", region: "Europe", provider: "peeringdb", sort: "status" })).total).toBeGreaterThan(0);
  });

  it("a network listed by two sources at one exchange is one membership", async () => {
    const before = (await Q.getOverview(db)).members.memberships;
    await db.query("insert into exchange_members (exchange_id, asn, provider) select exchange_id, asn, 'ixf' from exchange_members where provider = 'peeringdb' on conflict do nothing");
    expect((await Q.getOverview(db)).members.memberships).toBe(before);
    await db.query("delete from exchange_members where provider = 'ixf'");
  });

  it("series keep gaps as nulls", async () => {
    const ex = (await db.query<{ id: number }>("select id from exchanges where name='INEX LAN1'")).rows[0];
    const src = (await db.query<{ id: string }>("select id from data_sources where exchange_id=$1 and kind='traffic'", [ex.id])).rows[0];
    for (const r of Q.RANGES) {
      const s = await Q.getSeries(db, ex.id, src.id, r.id);
      expect(s.length).toBeGreaterThan(0);
      expect(s.every((p) => p.inbound === null || p.inbound > 0)).toBe(true);
    }
    const yr = await Q.getSeries(db, ex.id, src.id, "1y");
    expect(yr.filter((p) => p.inbound !== null).length).toBeGreaterThanOrEqual(1);
    expect(yr.filter((p) => p.inbound === null).length).toBeGreaterThan(300);
    const sample = await Q.getSampleSeries(db, "1y");
    expect(sample.some((p) => p.reporting > 0)).toBe(true);
    expect(sample.filter((p) => p.reporting === 0).every((p) => p.throughput === null)).toBe(true);
  });

  it("detail, sources, research queries execute", async () => {
    const slug = (await db.query<{ slug: string }>("select slug from exchanges where name='INEX LAN1'")).rows[0].slug;
    const d = await Q.getExchange(db, slug);
    expect(d?.members[0].asn).toBe(1213);
    expect(d?.sources.some((s) => s.provider === "ixf")).toBe(true);
    expect((await Q.getSources(db)).length).toBeGreaterThan(5);
    const s = await Q.getSource(db, "isoc_pulse:ixp_stats");
    expect(s?.raw?.http_status).toBe(401);
    expect(s?.logs.length).toBeGreaterThan(0);
    await Q.getRegions(db);
    await Q.getJobs(db);
    await Q.getRecentErrors(db);
    expect((await Q.getAsns(db, "AS1213"))[0].exchanges).toBe(1);
    expect((await Q.getAsns(db, "telekom")).length).toBe(1);
    expect((await Q.getAsnDetail(db, 3320)).exchanges.length).toBe(1);
    await Q.getYoY(db);
    await Q.getMonthlyTop(db);
    expect((await Q.getMetadataTrend(db, "peeringdb_net_count")).length).toBe(1);
    expect((await Q.getAvailabilityHistory(db)).length).toBeGreaterThan(0);
    await Q.getDistribution(db);
    expect((await Q.getDailyAggregatesCsvRows(db)).length).toBeGreaterThan(0);
  });
});

describe("read queries with samples inside the 30-minute window", () => {
  let db: Awaited<ReturnType<typeof createTestDb>>;
  beforeAll(async () => {
    db = await ingestedDb(0);
  });
  afterAll(async () => db.close());

  it("current traffic is exactly the newest stored samples", async () => {
    const o = await Q.getOverview(db);
    expect(o.current).toMatchObject({
      directionalExchanges: 1,
      inboundBps: 860690528264,
      outboundBps: 860765277696,
      aggregateOnlyExchanges: 1,
      aggregateOnlyBps: 20154973385759,
      // DE-CIX total + the larger INEX direction. Directions are never added together.
      throughputBps: 20154973385759 + 860765277696,
    });
    expect((await Q.getRanking(db)).map((r) => [r.name, r.throughputBps])).toEqual([
      ["DE-CIX Frankfurt", 20154973385759],
      ["INEX LAN1", 860765277696],
    ]);
    expect((await Q.listExchanges(db, { status: "LIVE" })).rows.map((r) => r.name)).toEqual(["DE-CIX Frankfurt", "INEX LAN1"]);
  });
});
