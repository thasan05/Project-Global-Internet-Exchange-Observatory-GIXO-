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

/**
 * Which connection a process uses (Neon gives two strings for one database):
 * - "pooled": web requests. DATABASE_URL (PgBouncer, transaction mode on Neon).
 * - "direct": migrations and the ingestion worker, which rely on session state (SET) and run long
 *   batches. DATABASE_URL_UNPOOLED, falling back to DATABASE_URL where only one string exists.
 * Scripts opt in to "direct" with GIXO_DB_CONNECTION=direct (set in package.json).
 */
type ConnectionKind = "pooled" | "direct";

function connectionKind(): ConnectionKind {
  return process.env.GIXO_DB_CONNECTION === "direct" ? "direct" : "pooled";
}

export function databaseUrl(kind: ConnectionKind = connectionKind()): string | undefined {
  if (kind === "direct") return process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
  return process.env.DATABASE_URL || process.env.DATABASE_URL_UNPOOLED;
}

export function isDbConfigured(): boolean {
  return Boolean(databaseUrl());
}

/** The subset of pg.Pool that GIXO uses; also satisfied by @neondatabase/serverless's Pool. */
interface PoolLike {
  connect(): Promise<{ query: pg.PoolClient["query"]; release(): void }>;
  end(): Promise<void>;
}

let pool: PoolLike | null = null;
let poolInit: Promise<PoolLike> | null = null;
const utcReady = new WeakSet<object>();

async function createPool(): Promise<PoolLike> {
  const connectionString = databaseUrl();
  if (!connectionString) throw new Error("DATABASE_URL is not set. See docs/DEPLOYMENT.md.");
  const options = {
    connectionString,
    max: Number(process.env.DATABASE_POOL_MAX ?? 5),
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 15_000,
  };

  // GIXO_DB_DRIVER=neon-websocket: Neon's serverless driver, a node-postgres-compatible Pool that
  // tunnels over WebSockets on port 443. For networks that block outbound port 5432.
  if (process.env.GIXO_DB_DRIVER === "neon-websocket") {
    const [{ Pool, neonConfig }, { default: ws }] = await Promise.all([import("@neondatabase/serverless"), import("ws")]);
    neonConfig.webSocketConstructor = ws;
    return new Pool(options) as unknown as PoolLike;
  }

  // Default: node-postgres over TCP. On Vercel (Fluid compute), attachDatabasePool lets the
  // platform close idle clients before a function instance is suspended.
  const p = new pg.Pool(options);
  if (process.env.VERCEL) {
    const { attachDatabasePool } = await import("@vercel/functions");
    attachDatabasePool(p);
  }
  return p;
}

async function getPool(): Promise<PoolLike> {
  if (pool) return pool;
  poolInit ??= createPool().then((p) => (pool = p));
  return poolInit;
}

export function getDb(): Db {
  if (!databaseUrl()) {
    throw new Error("DATABASE_URL is not set. See docs/DEPLOYMENT.md.");
  }
  // Every session works in UTC. The database default is UTC (migration 0004), which also covers
  // pooled connections where a session SET does not persist; the SET here is a direct-connection
  // safeguard, awaited before a fresh client's first query.
  const run = async (text: string, params?: unknown[]) => {
    const client = await (await getPool()).connect();
    try {
      if (!utcReady.has(client)) {
        await client.query("set time zone 'UTC'");
        utcReady.add(client);
      }
      return await client.query(text, params as unknown[] | undefined);
    } finally {
      client.release();
    }
  };
  return {
    query: async <T,>(text: string, params?: unknown[]) => {
      const r = await run(text, params);
      return { rows: r.rows as T[] };
    },
    exec: async (sql: string) => {
      await run(sql);
    },
  };
}

export async function closeDb(): Promise<void> {
  const p = pool ?? (poolInit ? await poolInit : null);
  pool = null;
  poolInit = null;
  if (p) await p.end();
}
