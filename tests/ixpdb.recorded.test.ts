import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HttpClient } from "../src/lib/ingestion/http";
import { runSource } from "../src/lib/ingestion/pipeline";
import { IxpdbAdapter } from "../src/lib/ingestion/adapters/ixpdb";
import { resolveExchanges } from "../src/lib/ingestion/resolve";
import { createTestDb } from "./helpers/pglite";

// Real IXPDB responses recorded by CI (see provenance block inside each fixture).
const rec = (name: string) => JSON.parse(readFileSync(join(__dirname, "fixtures/recorded", name), "utf8")) as { provenance: { url: string }; body: unknown };
const providers = rec("ixpdb-provider-list.json");
const traffic = rec("ixpdb-traffic-list.json");

const fetchImpl = (async (input: string | URL) => {
  const u = String(input);
  const f = u.endsWith("/provider/list") ? providers : u.endsWith("/traffic/list") ? traffic : null;
  if (!f) return new Response("not recorded", { status: 404 });
  return new Response(JSON.stringify(f.body), { status: 200, headers: { "content-type": "application/json" } });
}) as typeof fetch;

describe("IXPDB adapter against the real recorded provider list", () => {
  let db: Awaited<ReturnType<typeof createTestDb>>;
  beforeAll(async () => {
    db = await createTestDb();
  });
  afterAll(async () => db.close());

  it("stores every provider without a duplicate-key upsert failure and registers grapher sources", async () => {
    const http = new HttpClient({ fetchImpl, sleep: async () => undefined, defaultHostSpacingMs: 0 });
    const now = new Date("2026-12-02T20:30:00Z");
    const ctx = { db, http, env: {}, now: () => now, jobId: null, log: async () => undefined };
    // Real directory order: PeeringDB has already created these exchanges. In the recorded list,
    // PeeringDB ids 4322, 2495, 2494, 4200 and 626 are each claimed by two IXPDB providers.
    const pdbIds = [4322, 2495, 2494, 4200, 626];
    await resolveExchanges(db, "peeringdb", pdbIds.map((id) => ({ externalId: String(id), name: `pdb-${id}`, country: null, city: null, allowAttributeMatch: false })));
    const adapter = new IxpdbAdapter();
    const [desc] = await adapter.discover();
    const res = await runSource(ctx as never, adapter, desc);
    expect(res.status, JSON.stringify(res)).toBe("ok");
    const n = await db.query<{ n: number }>("select count(*)::int n from exchange_source_refs where provider='ixpdb'");
    expect(n.rows[0].n).toBeGreaterThan(1000);
    const g = await db.query<{ n: number }>("select count(*)::int n from data_sources where provider='ixp_manager'");
    expect(g.rows[0].n).toBeGreaterThan(30);
    // Both Barcelona-IX providers land on the one PeeringDB exchange, with one metadata row per metric/day.
    const dup = await db.query<{ n: number }>(
      "select count(*)::int n from exchange_source_refs r join exchange_source_refs p on p.exchange_id=r.exchange_id and p.provider='peeringdb' and p.external_id='4322' where r.provider='ixpdb'",
    );
    expect(dup.rows[0].n).toBe(2);
  }, 60_000);
});
