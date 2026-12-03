import { describe, expect, it } from "vitest";
import { createTestDb } from "./helpers/pglite";

describe("migrations", () => {
  it("apply cleanly and are idempotent", async () => {
    const db = await createTestDb();
    const t = await db.query<{ table_name: string }>(
      "select table_name from information_schema.tables where table_schema='public' order by 1",
    );
    const names = t.rows.map((r) => r.table_name);
    for (const n of ["exchanges","exchange_aliases","exchange_locations","networks","autonomous_systems","exchange_members","data_sources","traffic_measurements","exchange_metadata","ingestion_jobs","ingestion_logs","daily_aggregates","monthly_aggregates"]) {
      expect(names).toContain(n);
    }
    const { migrate } = await import("../src/lib/migrate");
    expect(await migrate(db)).toEqual([]);
    await db.close();
  });
});
