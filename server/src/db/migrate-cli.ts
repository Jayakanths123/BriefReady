import { createDb } from "./connection.js";
import { runMigrations } from "./migrate.js";

const db = await createDb();
const applied = await runMigrations(db);
console.log(JSON.stringify({ applied }));
await db.close();
