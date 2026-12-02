import pg from "pg";

/** Minimal database surface used across GIXO. Implemented by node-postgres and by PGlite in tests. */
export interface Db {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<{ rows: T[] }>;
  /** Run a multi-statement SQL script without parameters. */
  exec(sql: string): Promise<void>;
}

// int8 / numeric come back as strings from node-postgres. All GIXO int8 values
// (bps up to ~1e14, counts, ids) are well inside Number.MAX_SAFE_INTEGER.
pg.types.setTypeParser(20, (v) => (v === null ? null : Number(v)));
pg.types.setTypeParser(1700, (v) => (v === null ? null : Number(v)));

let pool: pg.Pool | null = null;

export function isDbConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL);
}

export function getDb(): Db {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is not set. See docs/DEPLOYMENT.md.");
  }
  if (!pool) {
    pool = new pg.Pool({
      connectionString: process.env.DATABASE_URL,
      max: Number(process.env.DATABASE_POOL_MAX ?? 5),
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 15_000,
    });
    // Sessions always work in UTC.
    pool.on("connect", (client) => {
      client.query("set time zone 'UTC'").catch(() => undefined);
    });
  }
  const p = pool;
  return {
    query: async <T,>(text: string, params?: unknown[]) => {
      const r = await p.query(text, params as unknown[] | undefined);
      return { rows: r.rows as T[] };
    },
    exec: async (sql: string) => {
      await p.query(sql);
    },
  };
}

export async function closeDb(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
  }
}
