import { PGlite, types } from "@electric-sql/pglite";
import type { Db } from "../../src/lib/db";
import { migrate } from "../../src/lib/migrate";

/** A real PostgreSQL (WASM) instance with the GIXO schema applied, for integration tests. */
export async function createTestDb(): Promise<Db & { close(): Promise<void> }> {
  const pg = new PGlite({
    parsers: {
      [types.INT8]: (v: string) => Number(v),
      [types.NUMERIC]: (v: string) => Number(v),
    },
  });
  await pg.exec("set time zone 'UTC'");
  const db = {
    query: async <T,>(text: string, params?: unknown[]) => {
      const r = await pg.query<T>(text, params as unknown[] | undefined);
      return { rows: r.rows };
    },
    exec: async (sql: string) => {
      await pg.exec(sql);
    },
    close: () => pg.close(),
  };
  await migrate(db);
  return db;
}
