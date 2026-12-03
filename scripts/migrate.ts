import { closeDb, getDb } from "../src/lib/db";
import { migrate } from "../src/lib/migrate";

// Migrations and ingestion use the direct (non-pooled) connection: they rely on session state.
process.env.GIXO_DB_CONNECTION ??= "direct";

const applied = await migrate(getDb());
console.log(applied.length ? `Applied migrations: ${applied.join(", ")}` : "Database schema is up to date.");
await closeDb();
