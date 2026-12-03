import { closeDb, getDb } from "../src/lib/db";
import { migrate } from "../src/lib/migrate";

const applied = await migrate(getDb());
console.log(applied.length ? `Applied migrations: ${applied.join(", ")}` : "Database schema is up to date.");
await closeDb();
