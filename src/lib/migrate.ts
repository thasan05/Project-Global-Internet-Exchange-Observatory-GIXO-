import fs from "node:fs";
import path from "node:path";
import type { Db } from "./db";

export const MIGRATIONS_DIR = path.join(process.cwd(), "db", "migrations");

export async function migrate(db: Db, dir = MIGRATIONS_DIR): Promise<string[]> {
  await db.exec(
    "create table if not exists schema_migrations (version text primary key, applied_at timestamptz not null default now())",
  );
  const done = new Set(
    (await db.query<{ version: string }>("select version from schema_migrations")).rows.map((r) => r.version),
  );
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  const applied: string[] = [];
  for (const file of files) {
    const version = file.replace(/\.sql$/, "");
    if (done.has(version)) continue;
    const sql = fs.readFileSync(path.join(dir, file), "utf8");
    await db.exec(`begin;\n${sql}\ninsert into schema_migrations (version) values ('${version}');\ncommit;`);
    applied.push(version);
  }
  return applied;
}
