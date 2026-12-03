import type { Db } from "./db";
import { getDb, isDbConfigured } from "./db";

/** Run a page's data loader only when a database is configured; otherwise the page renders its "not connected" state. */
export async function withDb<T>(fn: (db: Db) => Promise<T>): Promise<T | null> {
  if (!isDbConfigured()) return null;
  return fn(getDb());
}
