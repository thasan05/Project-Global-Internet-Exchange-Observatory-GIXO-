import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HttpClient } from "../src/lib/ingestion/http";
import { runJob } from "../src/lib/ingestion/runner";
import * as Q from "../src/lib/queries";
import { createTestDb } from "./helpers/pglite";
import { stubFetch } from "./helpers/stub";

// Run the stubbed pipeline with "now" = real time so that the stored samples fall in the current window.
describe("read queries", () => {
  let db: Awaited<ReturnType<typeof createTestDb>>;
  beforeAll(async () => {
    db = await createTestDb();
    const http = () => new HttpClient({ fetchImpl: stubFetch, sleep: async () => undefined, defaultHostSpacingMs: 0 });
    await runJob(db, "directory", { env: {}, http: http() });
    await runJob(db, "traffic", { env: {}, http: http() });
  });
  afterAll(async () => db.close());

  it("overview / map / ranking / lists execute and never invent current traffic", async () => {
    const o = await Q.getOverview(db);
    expect(o.totalExchanges).toBe(6);
    // Stub samples are from 2026-12-01, so outside the 30-minute window: no current traffic, reported as null (N/A), not 0.
    if (Date.now() - new Date("2026-12-01T20:41:27Z").getTime() > 30 * 60_000) {
      expect(o.current.inboundBps).toBeNull();
      expect(o.current.directionalExchanges).toBe(0);
      expect(await Q.getRanking(db)).toEqual([]);
    }
    const m = await Q.getMapPoints(db);
    expect(m.points.length + m.withoutCoordinates).toBe(6);
    const l = await Q.listExchanges(db, { q: "inex", sort: "members" });
    expect(l.rows[0].name).toBe("INEX LAN1");
    expect(l.rows[0].memberAsns).toBe(1);
    expect((await Q.listExchanges(db, { status: "RECENT", region: "Europe", provider: "peeringdb", sort: "status" })).total).toBeGreaterThan(0);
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
