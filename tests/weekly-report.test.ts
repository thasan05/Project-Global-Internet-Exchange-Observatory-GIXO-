import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { SECTIONS, computeFacts, lastCompleteWeek, weekStarting } from "../src/lib/reports/facts";
import type { Fact } from "../src/lib/reports/facts";
import { REPORT_MODEL, figures, mergeSentences, proposeSentences, rejectReason } from "../src/lib/reports/rewrite";
import type { ModelClient } from "../src/lib/reports/rewrite";
import { generateReport, getDraft, getReport, listReports, reviewDraft } from "../src/lib/reports/weekly";
import { createTestDb } from "./helpers/pglite";

type TestDb = Awaited<ReturnType<typeof createTestDb>>;
const WEEK = weekStarting("2026-12-14");

/** A small history with explicit timestamps (nothing here depends on the current date). Names and values are test data. */
async function seed(db: TestDb) {
  const job = async (type: string, at: string, status = "succeeded") =>
    (await db.query<{ id: number }>("insert into ingestion_jobs (job_type, trigger, status, started_at, finished_at) values ($1,'test',$2,$3::timestamptz,$3::timestamptz + interval '5 minutes') returning id", [type, status, at])).rows[0].id;
  const log = (jobId: number, source: string, at: string, message: string, http: number | null = 200) =>
    db.query("insert into ingestion_logs (job_id, source_id, level, message, http_status, at) values ($1,$2,'info',$3,$4,$5)", [jobId, source, message, http, at]);
  const source = (id: string, provider: string, kind: string, name: string, exchange: number | null, via: string | null = null) =>
    db.query("insert into data_sources (id, provider, name, kind, endpoint, format, exchange_id, discovered_via) values ($1,$2,$3,$4,$5,'JSON',$6,$7)", [id, provider, name, kind, `https://feeds.example/${kind}`, exchange, via]);
  const exchange = async (name: string, city: string, country: string, provider: string, at: string) =>
    (await db.query<{ id: number }>("insert into exchanges (slug, name, city, country, primary_source, created_at) values ($1,$2,$3,$4,$5,$6) returning id", [name.toLowerCase().replace(/\W+/g, "-"), name, city, country, provider, at])).rows[0].id;
  const ref = (id: number, provider: string, ext: string, first: string, last: string, method = "origin") =>
    db.query("insert into exchange_source_refs (exchange_id, provider, external_id, match_method, first_seen_at, last_seen_at) values ($1,$2,$3,$4,$5,$6)", [id, provider, ext, method, first, last]);
  const meta = (id: number, sourceId: string, metric: string, on: string, value: number) =>
    db.query("insert into exchange_metadata (exchange_id, source_id, metric, observed_on, value_numeric, observed_at) values ($1,$2,$3,$4::date,$5,$4::date + interval '2 hours')", [id, sourceId, metric, on, value]);
  const directional = (id: number, sourceId: string, ts: string, peak: number, interval = 300, average = peak) =>
    db.query(
      `insert into traffic_measurements (exchange_id, source_id, ts, interval_seconds, inbound_bps, outbound_bps, peak_inbound_bps, peak_outbound_bps, measurement_type, raw_unit, source_reference)
       values ($1,$2,$3,$4,$6::bigint,$6::bigint / 2,$5::bigint,$5::bigint / 2,'measured_directional','bps','https://feeds.example/traffic?period=day')`,
      [id, sourceId, ts, interval, peak, average],
    );

  await source("peeringdb:directory", "peeringdb", "directory", "PeeringDB directory", null);
  await source("ixpdb:directory", "ixpdb", "directory", "IXPDB directory", null);
  await source("pch:directory", "pch", "directory", "PCH directory", null);

  // PeeringDB was read on the 6th (first ever), 13th, 16th and 20th; IXPDB on the 6th and 20th; PCH for the first time on the 20th.
  const first = "2026-12-06T02:24:00Z";
  for (const d of ["06", "13", "16", "20"]) {
    const id = await job("directory", `2026-12-${d}T02:23:00Z`);
    await log(id, "peeringdb:directory", `2026-12-${d}T02:25:00Z`, "ok: 5 rows");
    if (d === "06" || d === "20") await log(id, "ixpdb:directory", `2026-12-${d}T02:26:00Z`, "ok: 2 rows");
    if (d === "20") await log(id, "pch:directory", `2026-12-${d}T02:27:00Z`, "ok: 1 rows");
    if (d === "16") await log(id, "ixpdb:directory", `2026-12-${d}T02:26:00Z`, "timeout: request timed out", null);
  }
  const last = "2026-12-20T02:24:00Z";
  const inex = await exchange("INEX LAN1", "Dublin", "IE", "peeringdb", first);
  await ref(inex, "peeringdb", "48", first, last);
  // Two IXPDB entries for one exchange: losing one is not a delisting.
  await ref(inex, "ixpdb", "71", first, "2026-12-06T02:24:30Z", "peeringdb_id");
  await ref(inex, "ixpdb", "72", first, last, "peeringdb_id");
  const alpha = await exchange("Alpha IX", "Berlin", "DE", "peeringdb", first);
  await ref(alpha, "peeringdb", "100", first, last);
  const newcomer = await exchange("Newcomer 7-IX", "Nairobi", "KE", "peeringdb", "2026-12-16T02:24:00Z");
  await ref(newcomer, "peeringdb", "900", "2026-12-16T02:24:00Z", last);
  const gone = await exchange("Gone IX", "Lima", "PE", "peeringdb", first);
  await ref(gone, "peeringdb", "300", first, "2026-12-13T02:24:00Z");
  const moved = await exchange("Moved IX", "Rome", "IT", "peeringdb", first);
  await ref(moved, "peeringdb", "400", first, "2026-12-16T02:24:00Z");
  await ref(moved, "ixpdb", "73", first, last, "peeringdb_id");
  const pchOnly = await exchange("PCH Baseline IX", "Accra", "GH", "pch", "2026-12-20T02:26:30Z");
  await ref(pchOnly, "pch", "5", "2026-12-20T02:26:30Z", "2026-12-20T02:26:30Z");
  const fra = await exchange("DE-CIX Frankfurt", "Frankfurt", "DE", "peeringdb", first);
  await ref(fra, "peeringdb", "31", first, last);

  for (const [id, was, now] of [[inex, 120, 132], [alpha, 50, 47], [moved, 10, 10]]) {
    await meta(id, "peeringdb:directory", "peeringdb_member_asn_count", "2026-12-13", was);
    await meta(id, "peeringdb:directory", "peeringdb_member_asn_count", "2026-12-20", now);
  }
  await db.query("insert into autonomous_systems (asn, name, source) values (1213, 'HEAnet', 'peeringdb')");
  await db.query(
    `insert into exchange_members (exchange_id, asn, provider, first_seen_at, last_seen_at) values
       ($1, 3320, 'peeringdb', '${first}', '${last}'), ($1, 1213, 'peeringdb', '2026-12-16T02:24:00Z', '${last}'), ($1, 64500, 'peeringdb', '${last}', '${last}')`,
    [inex],
  );

  await source("ixp_manager:inex", "ixp_manager", "traffic", "IXP Manager grapher — inex #1", inex);
  await source("ixp_manager:alpha", "ixp_manager", "traffic", "IXP Manager grapher — alpha #1", alpha);
  await source("ixp_manager:moved", "ixp_manager", "traffic", "IXP Manager grapher — moved #1", moved);
  await source("decix:FRA", "decix", "traffic", "DE-CIX Frankfurt aggregate traffic (FRA)", fra, "https://www.de-cix.net/en/locations/frankfurt/statistics");
  await source("ixf:broken", "ixf", "membership", "IX-F member export — broken.example", null);
  // A record between two similar samples, against a year of consolidated history.
  await directional(inex, "ixp_manager:inex", "2026-03-01T00:00:00Z", 800e9, 86400, 500e9);
  for (const [ts, v] of [["2026-12-16T19:00:00Z", 900e9], ["2026-12-16T19:05:00Z", 950.5e9], ["2026-12-16T19:10:00Z", 905e9], ["2026-12-20T23:50:00Z", 600e9]] as const) await directional(inex, "ixp_manager:inex", ts, v);
  // A lone spike, then silence from the 17th while GIXO keeps calling.
  await directional(alpha, "ixp_manager:alpha", "2026-10-01T00:00:00Z", 100e9, 86400, 60e9);
  for (const [ts, v] of [["2026-12-17T11:50:00Z", 40e9], ["2026-12-17T11:55:00Z", 500e9], ["2026-12-17T12:00:00Z", 41e9]] as const) await directional(alpha, "ixp_manager:alpha", ts, v);
  // This feed keeps only averages in its old samples, so beating one is not a record. Comparable 5-minute history: a few days.
  await directional(moved, "ixp_manager:moved", "2026-06-01T00:00:00Z", 1.5e9, 86400);
  // And GIXO stopped calling it on the 18th, so its silence proves nothing.
  await directional(moved, "ixp_manager:moved", "2026-12-10T00:00:00Z", 1e9);
  await directional(moved, "ixp_manager:moved", "2026-12-18T00:00:00Z", 2e9);
  for (const [on, v] of [["2026-12-13", 22297595572415], ["2026-12-20", 22410000000000]] as const) await meta(fra, "decix:FRA", "reported_all_time_peak_bps", on, v);
  await db.query(
    `insert into traffic_measurements (exchange_id, source_id, ts, interval_seconds, total_bps, measurement_type, raw_unit, source_reference)
     values ($1,'decix:FRA','2026-12-20T23:50:00Z',300,20154973385759,'measured_aggregate','bps','https://www.de-cix.net/api/traffic/FRA/2days')`,
    [fra],
  );

  const t1 = await job("traffic", "2026-12-18T00:00:00Z", "partial");
  await log(t1, "ixp_manager:moved", "2026-12-18T00:01:00Z", "ok: 1 rows");
  await log(t1, "ixf:broken", "2026-12-15T02:30:00Z", "ok: 9 rows");
  await job("traffic", "2026-12-19T00:00:00Z", "failed");
  const t2 = await job("traffic", "2026-12-20T23:45:00Z", "partial");
  await log(t2, "ixp_manager:inex", "2026-12-20T23:51:00Z", "ok: 1 rows");
  await log(t2, "decix:FRA", "2026-12-20T23:51:00Z", "ok: 1 rows");
  await log(t2, "ixp_manager:alpha", "2026-12-20T23:51:00Z", "HTTP 403: access forbidden", 403);
  await log(t2, "ixf:broken", "2026-12-20T02:30:00Z", "timeout: request timed out", null);
  // After the week: must not change the report.
  const after = await job("directory", "2026-12-21T02:23:00Z");
  await log(after, "peeringdb:directory", "2026-12-21T02:25:00Z", "ok: 5 rows");
  await exchange("Later IX", "Oslo", "NO", "peeringdb", "2026-12-21T02:24:00Z");
  await directional(inex, "ixp_manager:inex", "2026-12-21T01:00:00Z", 2e12);
}

/** Every row a fact points to must exist, with the timestamp the fact gives. */
async function expectEvidenceStored(db: TestDb, facts: Fact[]) {
  for (const f of facts) {
    expect(f.links.length, f.id).toBeGreaterThan(0);
    for (const e of f.evidence) {
      if (e.where) {
        const n = (await db.query<{ n: number }>(`select count(*)::int as n from ${e.table} where ${e.where}`)).rows[0].n;
        expect(n, `${f.id}: ${e.table} where ${e.where}`).toBe(e.rows);
        continue;
      }
      const keys = Object.entries(e.key!);
      const rows = (await db.query<Record<string, unknown>>(`select * from ${e.table} where ${keys.map(([k], i) => `${k}::text = $${i + 1}`).join(" and ")}`, keys.map(([, v]) => String(v)))).rows;
      expect(rows.length, `${f.id}: ${e.table} ${JSON.stringify(e.key)}`).toBe(1);
      const times = Object.values(rows[0]).filter((v): v is Date => v instanceof Date).map((v) => v.toISOString());
      expect(times, `${f.id}: ${e.table} ${JSON.stringify(e.key)}`).toContain(e.at);
    }
  }
}

describe("weekly report facts", () => {
  let db: TestDb;
  let facts: Fact[];
  const say = (id: string) => facts.find((f) => f.id === id)?.statement;
  beforeAll(async () => {
    db = await createTestDb();
    await seed(db);
    facts = await computeFacts(db, WEEK);
  });
  afterAll(async () => db.close());

  it("picks whole Monday-to-Monday weeks in UTC", () => {
    const start = (s: string) => lastCompleteWeek(new Date(s)).start.toISOString().slice(0, 10);
    expect(start("2026-12-20T23:59:59Z")).toBe("2026-12-07");
    expect(start("2026-12-21T00:00:00Z")).toBe("2026-12-14");
    expect(start("2026-12-22T19:50:00+06:00")).toBe("2026-12-14");
    expect(() => weekStarting("2026-12-15")).toThrow("not a Monday");
    expect(() => weekStarting("2026-13-01")).toThrow("not a Monday");
  });

  it("reports new exchanges, but not a directory's first read or anything after the week", () => {
    expect(facts.filter((f) => f.id.startsWith("new-")).map((f) => f.statement)).toEqual(["Newcomer 7-IX (Nairobi, Kenya) was recorded for the first time on 2026-12-16, from PeeringDB."]);
    expect(say("read-pch")).toBe(
      "Packet Clearing House was read successfully 1 time in the week, most recently on 2026-12-20 02:27 UTC. The read on 2026-12-20 was the first ever, so what it listed is the starting point and is not reported as new.",
    );
    expect(say("known")).toBe("GIXO held records of 7 exchanges at the end of the week.");
  });

  it("reports delisted exchanges and who still lists them", () => {
    expect(facts.filter((f) => f.id.startsWith("delisted-")).map((f) => f.statement)).toEqual([
      "Gone IX (Lima, Peru) was missing from PeeringDB when GIXO read it on 2026-12-20; it was last listed there on 2026-12-13. No other directory GIXO reads lists it, which does not prove that the exchange has closed.",
      "Moved IX (Rome, Italy) was missing from PeeringDB when GIXO read it on 2026-12-20; it was last listed there on 2026-12-16. It is still listed by Euro-IX IXPDB.",
    ]);
  });

  it("compares two stored member counts and names only networks with a stored first sighting", () => {
    expect(say("members-total")).toBe(
      "At the 3 exchanges counted in PeeringDB on both 2026-12-13 and 2026-12-20, memberships (one per network per exchange) went from 180 to 189, 9 more. The count rose at 1 exchange and fell at 1.",
    );
    expect(say("members-1")).toBe("INEX LAN1 (Dublin, Ireland) went from 120 networks on 2026-12-13 to 132 on 2026-12-20, 12 more. First recorded there in that time: HEAnet (AS1213) and AS64500.");
    expect(say("members-2")).toBe("Alpha IX (Berlin, Germany) went from 50 networks on 2026-12-13 to 47 on 2026-12-20, 3 fewer.");
    expect(say("members-3")).toBeUndefined();
  });

  it("reports traffic records only against enough history, and flags lone spikes", () => {
    expect(facts.filter((f) => f.section === "traffic").map((f) => f.statement)).toEqual([
      "The all-time peak that DE-CIX Frankfurt (Frankfurt, Germany) publishes rose from 22.30 Tbps (read on 2026-12-13) to 22.41 Tbps (read on 2026-12-20).",
      "INEX LAN1 (Dublin, Ireland) reached 950.50 Gbps in the 5-minute sample of 2026-12-16 19:05 UTC, the highest rate GIXO holds for this feed since 2026-03-01; the previous highest was 800.00 Gbps on 2026-03-01.",
      "Alpha IX (Berlin, Germany) reached 500.00 Gbps in the 5-minute sample of 2026-12-17 11:55 UTC, the highest rate GIXO holds for this feed since 2026-10-01; the previous highest was 100.00 Gbps on 2026-10-01. The samples on either side were 40.00 Gbps and 41.00 Gbps, so this may be a counter error in the published data.",
    ]);
  });

  it("compares 5-minute samples only with 5-minute samples when a feed keeps no peaks in its old samples", async () => {
    // With 5-minute samples that go back far enough, the same feed does get its record.
    await db.query("insert into traffic_measurements (exchange_id, source_id, ts, interval_seconds, inbound_bps, measurement_type, raw_unit, source_reference) select exchange_id, source_id, '2026-11-10T00:00:00Z', 300, 1200000000, measurement_type, raw_unit, source_reference from traffic_measurements where source_id = 'ixp_manager:moved' limit 1");
    const again = await computeFacts(db, WEEK);
    await db.query("delete from traffic_measurements where source_id = 'ixp_manager:moved' and ts = '2026-11-10T00:00:00Z'");
    expect(again.find((f) => f.id === "peak-4")?.statement).toBe(
      "Moved IX (Rome, Italy) reached 2.00 Gbps in the 5-minute sample of 2026-12-18 00:00 UTC, the highest 5-minute sample GIXO holds for this feed since 2026-11-10; the previous highest was 1.20 Gbps on 2026-11-10.",
    );
  });

  it("reports stale sources only while GIXO was still calling them", () => {
    expect(facts.filter((f) => f.section === "sources").map((f) => f.statement)).toEqual([
      "IXP Manager grapher — alpha #1: the newest sample is from 2026-12-17 12:00 UTC. At GIXO's last attempt in the week, on 2026-12-20 23:51 UTC, the source answered HTTP 403.",
      "IX-F member export — broken.example: the last successful read was 2026-12-15 02:30 UTC. At GIXO's last attempt in the week, on 2026-12-20 02:30 UTC, the call failed.",
    ]);
    expect(say("jobs")).toBe("GIXO finished 3 traffic runs and 2 directory runs in the week; 2 finished with some sources unavailable and 1 failed.");
  });

  it("every fact points to stored rows with the same timestamps", async () => {
    await expectEvidenceStored(db, facts);
    expect(facts.find((f) => f.id === "members-1")!.evidence.length).toBe(4);
    expect(new Set(facts.map((f) => f.id)).size).toBe(facts.length);
    expect(facts.find((f) => f.id === "new-1")!.links).toContainEqual({ label: "PeeringDB page", href: "https://www.peeringdb.com/ix/900" });
  });

  it("says N/A, and claims no change, when nothing was collected", async () => {
    const empty = await createTestDb();
    const none = await computeFacts(empty, WEEK);
    expect(none.map((f) => f.statement)).toEqual([
      "GIXO held no exchange records at the end of the week.",
      "Traffic in the week: N/A. GIXO holds no traffic sample dated in it.",
      "New and delisted exchanges: N/A. GIXO did not read any exchange directory successfully in the week, so it cannot tell.",
      "Membership changes: N/A. GIXO has no PeeringDB member counts from the week, so there is nothing to compare.",
      "Traffic records: N/A. GIXO holds no traffic sample dated in the week.",
      "Stale sources: N/A. GIXO called no source on the last day of the week, so it cannot tell which ones had stopped.",
      "GIXO finished no ingestion run in the week, so this report cannot say what changed.",
      "PeeringDB was not read successfully in the week, so changes there are unknown.",
      "Euro-IX IXPDB was not read successfully in the week, so changes there are unknown.",
      "Packet Clearing House was not read successfully in the week, so changes there are unknown.",
    ]);
    await expectEvidenceStored(empty, none);
    await empty.close();
  });

  it("does not call a directory's first read a week without changes", async () => {
    const fresh = await createTestDb();
    await seed(fresh);
    const f = await computeFacts(fresh, weekStarting("2026-11-30"));
    expect(f.filter((x) => x.section === "exchanges").map((x) => x.statement)).toEqual([
      "New and delisted exchanges: N/A. The directories read in the week were read for the first time, so there is no earlier read to compare with.",
    ]);
    // The next week has no IXPDB or PCH read, so it speaks for PeeringDB only.
    const next = await computeFacts(fresh, weekStarting("2026-12-07"));
    expect(next.filter((x) => x.section === "exchanges").map((x) => x.statement)).toEqual(["In the week, no new exchange appeared in PeeringDB.", "In the week, no exchange disappeared from PeeringDB."]);
    await expectEvidenceStored(fresh, [...f, ...next]);
    await fresh.close();
  });

  it("counts what it does not list, and keeps the rows in the evidence", async () => {
    const many = await createTestDb();
    await seed(many);
    await many.query(
      `with e as (insert into exchanges (slug, name, primary_source, created_at) select 'bulk-' || n, 'Bulk ' || n, 'peeringdb', '2026-12-16T02:24:00Z' from generate_series(1, 14) n returning id, slug)
       insert into exchange_source_refs (exchange_id, provider, external_id, match_method, first_seen_at, last_seen_at) select id, 'peeringdb', slug, 'origin', '2026-12-16T02:24:00Z', '2026-12-20T02:24:00Z' from e`,
    );
    const f = await computeFacts(many, WEEK);
    const more = f.find((x) => x.id === "new-more")!;
    expect(more.statement).toBe("5 more exchanges were recorded for the first time in the week.");
    expect(more.evidence.filter((e) => e.table === "exchanges").length).toBe(5);
    expect(f.find((x) => x.id === "new-2")!.statement).toContain("(location N/A)");
    await expectEvidenceStored(many, f);
    await many.close();
  });
});

describe("checks on reworded sentences", () => {
  const fact = (id: string, statement: string, names: string[] = [], section: Fact["section"] = "membership"): Fact => ({ id, section, statement, names, evidence: [], links: [] });
  const facts = [
    fact("members-1", "INEX LAN1 (Dublin, Ireland) went from 1,120 networks on 2026-12-13 to 1,132 on 2026-12-20, 12 more. First recorded there in that time: HEAnet (AS1213).", ["INEX LAN1", "HEAnet"]),
    fact("members-2", "Alpha IX (Berlin, Germany) went from 50 networks on 2026-12-13 to 47 on 2026-12-20, 3 fewer.", ["Alpha IX"]),
    fact("peak-1", "INEX LAN1 (Dublin, Ireland) reached 950.50 Gbps in the 5-minute sample of 2026-12-16 19:05 UTC. The samples on either side were 1.00 Gbps and 2.00 Gbps, so this may be a counter error in the published data.", ["INEX LAN1"], "traffic"),
    fact("read-pch", "PCH was not read successfully in the week, so changes there are unknown.", ["PCH"], "coverage"),
  ];
  const byId = new Map(facts.map((f) => [f.id, f]));
  const check = (text: string, ...ids: string[]) => rejectReason(text, ids, byId);

  it("reads figures with their units", () => {
    expect(figures("1,811 of 20.38 Tbps, AS1213, 5-minute, 2026-12-16 19:05, 12 percent, 24 hours.")).toEqual(["1811", "20.38 tbps", "as1213", "5 minute", "2026-12-16", "19:05", "12 %", "24 hour"]);
  });

  it("accepts faithful sentences", () => {
    expect(check("INEX LAN1 in Dublin grew by 12 networks, from 1,120 on 2026-12-13 to 1132 on 2026-12-20, with HEAnet (AS1213) among the networks first recorded there.", "members-1")).toBeNull();
    expect(check("INEX LAN1 gained 12 networks while Alpha IX lost 3.", "members-1", "members-2")).toBeNull();
    for (const f of facts) expect(check(f.statement, f.id), f.id).toBeNull();
  });

  it.each([
    ["an invented number", "INEX LAN1 now has 1,140 networks.", ["members-1"], "figure not in its facts: 1140"],
    ["a number from a fact that is not cited", "INEX LAN1 gained 12 networks and now has 47.", ["members-1"], "figure not in its facts: 47"],
    ["the right number with the wrong unit", "INEX LAN1 reached 950.50 Tbps, perhaps a counter error.", ["peak-1"], "figure not in its facts: 950.50 tbps"],
    ["a dropped unit", "INEX LAN1 reached 950.50, perhaps a counter error.", ["peak-1"], "figure not in its facts: 950.50"],
    ["a rounded number", "INEX LAN1 reached 951 Gbps, perhaps a counter error.", ["peak-1"], "figure not in its facts: 951 gbps"],
    ["a computed percentage", "INEX LAN1 grew 1.1%.", ["members-1"], "figure not in its facts: 1.1 %"],
    ["a number spelled out", "INEX LAN1 gained a dozen networks.", ["members-1"], "claim not in its facts: dozen"],
    ["digits of another script", "INEX LAN1 gained ১২ networks.", ["members-1"], "contains a figure in an unusual notation"],
    ["a signed number", "INEX LAN1 changed by -12 networks.", ["members-1"], "contains a signed figure"],
    ["an unknown fact id", "INEX LAN1 gained 12 networks.", ["members-9"], "unknown fact id: members-9"],
    ["no fact id", "INEX LAN1 gained 12 networks.", [], "cites no fact"],
    ["the wrong direction", "INEX LAN1 lost 12 networks.", ["members-1"], "says something went down; its facts do not"],
    ["a lost subject", "One exchange gained 12 networks.", ["members-1"], "leaves out INEX LAN1"],
    ["an outside name", "INEX LAN1 gained 12 networks, ahead of LINX.", ["members-1"], "name not in its facts: LINX"],
    ["an invented cause", "INEX LAN1 gained 12 networks because of demand.", ["members-1"], "claim not in its facts: because"],
    ["an invented superlative", "INEX LAN1 had the largest gain, 12 networks.", ["members-1"], "claim not in its facts: largest"],
    ["a dropped negation", "PCH was read successfully in the week.", ["read-pch"], "leaves out the negation in read-pch"],
    ["a dropped warning", "INEX LAN1 reached 950.50 Gbps.", ["peak-1"], "leaves out the counter-error warning in peak-1"],
    ["a link", "INEX LAN1 gained 12 networks, see https://example.org.", ["members-1"], "contains markup or a link"],
    ["facts from two sections", "INEX LAN1 gained 12 networks and reached 950.50 Gbps.", ["members-1", "peak-1"], "mixes facts from different sections"],
  ])("rejects %s", (_, text, ids, reason) => {
    expect(rejectReason(text, ids, byId)).toBe(reason);
  });

  it("puts the template sentence back for whatever was rejected or left out, in the original order", () => {
    const m = mergeSentences(facts, [
      { text: "Alpha IX lost 3 networks.", factIds: ["members-2"] },
      { text: "INEX LAN1 now has 5,000 networks.", factIds: ["members-1"] },
    ]);
    expect(m.sentences).toEqual([
      { text: facts[0].statement, factIds: ["members-1"], origin: "template" },
      { text: "Alpha IX lost 3 networks.", factIds: ["members-2"], origin: "model" },
      { text: facts[2].statement, factIds: ["peak-1"], origin: "template" },
      { text: facts[3].statement, factIds: ["read-pch"], origin: "template" },
    ]);
    expect(m.rejected).toEqual([{ text: "INEX LAN1 now has 5,000 networks.", factIds: ["members-1"], reason: "figure not in its facts: 5000" }]);
  });
});

/** A stand-in for the Claude API. No test sends a real request. */
function stubModel(answer: { sentences?: { text: string; fact_ids: string[] }[]; stop_reason?: string; text?: string; error?: Error }) {
  const create = vi.fn(async () => {
    if (answer.error) throw answer.error;
    const text = answer.text ?? JSON.stringify({ sentences: (answer.sentences ?? []).map((s) => ({ ...s, section: "membership" })) });
    return { stop_reason: answer.stop_reason ?? "end_turn", content: [{ type: "thinking", thinking: "", signature: "" }, { type: "text", text, citations: null }], usage: { input_tokens: 900, output_tokens: 300 } };
  });
  return { client: { messages: { create } } as unknown as ModelClient, create };
}

describe("weekly report generation", () => {
  let db: TestDb;
  beforeAll(async () => {
    db = await createTestDb();
    await seed(db);
  });
  beforeEach(async () => {
    await db.exec("delete from weekly_reports; delete from ai_requests;");
  });
  afterAll(async () => db.close());
  const good = { text: "INEX LAN1 gained 12 networks, from 120 to 132.", fact_ids: ["members-1"] };

  it("is complete without any AI, and generating it twice changes nothing", async () => {
    expect(await listReports(db)).toEqual([]);
    const a = await generateReport(db, WEEK);
    expect(a).toMatchObject({ created: true, revision: 1, aiStatus: "none", ai: { outcome: "off" } });
    const stored = (await getReport(db, "2026-12-14"))!;
    expect(stored.facts).toEqual(await computeFacts(db, WEEK));
    expect(stored.template.map((s) => s.text)).toEqual(stored.facts.map((f) => f.statement));
    expect(new Set(stored.facts.map((f) => f.section))).toEqual(new Set(SECTIONS.map((s) => s.id)));
    expect(stored.approved).toBeNull();
    expect(await generateReport(db, WEEK)).toMatchObject({ created: false, id: a.id, revision: 1 });
    expect(await generateReport(db, WEEK, { force: true })).toMatchObject({ created: true, id: a.id, revision: 2 });
    expect(await listReports(db)).toEqual([{ week: "2026-12-14" }]);
    expect((await db.query("select 1 from ai_requests")).rows).toEqual([]);
  });

  it("refuses a week that is not over", async () => {
    await expect(generateReport(db, WEEK, { now: new Date("2026-12-20T23:59:59Z") })).rejects.toThrow("not over yet");
  });

  it("sends only the computed facts, in the documented request shape", async () => {
    const { client, create } = stubModel({ sentences: [good] });
    const r = await generateReport(db, WEEK, { client });
    expect(create).toHaveBeenCalledTimes(1);
    const body = (create.mock.calls as unknown as [Record<string, any>][])[0][0];
    expect(Object.keys(body).sort()).toEqual(["max_tokens", "messages", "model", "output_config", "system"]);
    expect(body.model).toBe("claude-sonnet-5-6");
    expect(body.output_config.effort).toBe("low");
    expect(body.output_config.format.type).toBe("json_schema");
    expect(body.messages).toHaveLength(1);
    expect(JSON.parse(body.messages[0].content)).toEqual(r.facts.map(({ id, section, statement }) => ({ id, section, statement })));
  });

  it("drops an invented number and an unknown fact id, and keeps the template there", async () => {
    const { client } = stubModel({
      sentences: [good, { text: "Alpha IX went from 50 to 35 networks, 15 fewer.", fact_ids: ["members-2"] }, { text: "Gone IX was missing from PeeringDB, with no other directory listing it.", fact_ids: ["delisted-1", "made-up-7"] }],
    });
    const r = await generateReport(db, WEEK, { client });
    expect(r).toMatchObject({ aiStatus: "draft", ai: { outcome: "ok", accepted: 1 } });
    expect(r.ai!.rejected.map((x) => x.reason)).toEqual(["figure not in its facts: 35, 15", "unknown fact id: made-up-7"]);
    const draft = (await getDraft(db, r.id))!;
    expect(draft.sentences.filter((s) => s.origin === "model").map((s) => s.text)).toEqual([good.text]);
    expect(draft.sentences.find((s) => s.factIds[0] === "members-2")).toEqual({ text: r.facts.find((f) => f.id === "members-2")!.statement, factIds: ["members-2"], origin: "template" });
    // Nothing is lost: every fact is still covered.
    expect(new Set(draft.sentences.flatMap((s) => s.factIds))).toEqual(new Set(r.facts.map((f) => f.id)));
    expect((await db.query("select model, outcome, input_tokens, output_tokens from ai_requests")).rows).toEqual([{ model: REPORT_MODEL, outcome: "ok", input_tokens: 900, output_tokens: 300 }]);
  });

  it("shows AI wording only after a person approves the revision they read", async () => {
    const r = await generateReport(db, WEEK, { client: stubModel({ sentences: [good] }).client });
    const page = async () => (await getReport(db, "2026-12-14"))!;
    expect(await page()).toMatchObject({ approved: null, aiStatus: "draft" });
    expect(JSON.stringify(await page())).not.toContain(good.text);

    const again = await generateReport(db, WEEK, { force: true, client: stubModel({ sentences: [good] }).client });
    expect(await reviewDraft(db, r.id, r.revision, "approved")).toBe(false);
    expect((await page()).approved).toBeNull();

    expect(await reviewDraft(db, r.id, again.revision, "approved")).toBe(true);
    expect((await page()).approved!.sentences.map((s) => s.text)).toContain(good.text);
    expect(await reviewDraft(db, r.id, again.revision, "rejected")).toBe(true);
    expect((await page()).approved).toBeNull();
  });

  it("cannot approve a report that has no AI wording", async () => {
    const r = await generateReport(db, WEEK);
    expect(await reviewDraft(db, r.id, r.revision, "approved")).toBe(false);
    expect(await getDraft(db, r.id)).toBeNull();
  });

  it.each([
    ["a refusal", { stop_reason: "refusal", sentences: [good] }, "refusal"],
    ["a cut-off answer", { stop_reason: "max_tokens", text: '{"sentences":[{"fact' }, "max_tokens"],
    ["output that missed the schema", { stop_reason: "schema_enforcement_failed", text: "" }, "schema_enforcement_failed"],
    ["an answer that is not JSON", { text: "Here is the report" }, "invalid_output"],
    ["a failed request", { error: new Error("529 overloaded") }, "error"],
  ])("keeps the template after %s", async (_, answer, outcome) => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const r = await generateReport(db, WEEK, { client: stubModel(answer).client });
    quiet.mockRestore();
    expect(r).toMatchObject({ created: true, aiStatus: "none", ai: { outcome, accepted: 0 } });
    expect((await getReport(db, "2026-12-14"))!.template.length).toBe(r.facts.length);
    expect((await db.query<{ outcome: string }>("select outcome from ai_requests")).rows).toEqual([{ outcome }]);
  });

  it("stops at the monthly request cap", async () => {
    const { client, create } = stubModel({ sentences: [good] });
    await generateReport(db, WEEK, { client, monthlyRequestCap: 1 });
    const second = await generateReport(db, WEEK, { client, monthlyRequestCap: 1, force: true });
    expect(second).toMatchObject({ created: true, aiStatus: "none", ai: { outcome: "cap_reached" } });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("a proposal never throws", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect((await proposeSentences(stubModel({ error: new Error("offline") }).client, [])).outcome).toBe("error");
    quiet.mockRestore();
  });
});
