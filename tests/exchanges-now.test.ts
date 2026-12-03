import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb } from "./helpers/pglite";

// The exchanges_now view must never keep showing LIVE once the newest real sample has aged out,
// even if the worker that rewrites exchanges.status has stopped.
describe("exchanges_now read-time freshness", () => {
  let db: Awaited<ReturnType<typeof createTestDb>>;
  beforeAll(async () => {
    db = await createTestDb();
    const ins = (slug: string, status: string, ageSql: string | null) =>
      db.query(
        `insert into exchanges (slug, name, status, latest_traffic_at, primary_source)
         values ($1, $1, $2, ${ageSql === null ? "null" : `now() - interval '${ageSql}'`}, 'test')`,
        [slug, status],
      );
    await ins("fresh-live", "LIVE", "5 minutes");
    await ins("stale-live", "LIVE", "8 hours");
    await ins("ancient-live", "LIVE", "90 days");
    await ins("old-recent", "RECENT", "60 days");
    await ins("ok-recent", "RECENT", "3 days");
    await ins("meta", "METADATA_ONLY", null);
  });
  afterAll(async () => db.close());

  it("downgrades stale statuses and never upgrades", async () => {
    const r = await db.query<{ slug: string; status: string; stored_status: string }>("select slug, status, stored_status from exchanges_now order by slug");
    const by = Object.fromEntries(r.rows.map((x) => [x.slug, x.status]));
    expect(by).toEqual({
      "fresh-live": "LIVE",
      "stale-live": "RECENT",
      "ancient-live": "HISTORICAL",
      "old-recent": "HISTORICAL",
      "ok-recent": "RECENT",
      meta: "METADATA_ONLY",
    });
    expect(r.rows.find((x) => x.slug === "stale-live")?.stored_status).toBe("LIVE");
  });
});
