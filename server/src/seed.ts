import { createDb } from "./db/connection.js";
import { runMigrations } from "./db/migrate.js";
import { nanoid } from "nanoid";
import { runInitialPipeline } from "./agents/pipeline.js";

const db = await createDb();
await runMigrations(db);
const requestId = nanoid(10);
const runId = nanoid(12);
await db.query("insert into requests(id,title) values($1,$2)", [
  requestId,
  "Golden sample",
]);
await db.query(
  "insert into sources(request_id,label,kind,text) values($1,'S1','request',$2)",
  [
    requestId,
    "Build a modern website quickly. Include product listings, but I do not want online payments. We may need an admin dashboard later. Launch by March.",
  ],
);
await runInitialPipeline(db, requestId, runId);
console.log(JSON.stringify({ requestId, runId }));
await db.close();
