import { createDb } from "./db/connection.js";
import { runMigrations } from "./db/migrate.js";

const db = await createDb();
await runMigrations(db);
console.log("PGlite seed database ready.");
await db.close();
