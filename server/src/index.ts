import pino from "pino";
import { createDb } from "./db/connection.js";
import { runMigrations } from "./db/migrate.js";
import { createApp } from "./app.js";
import { config } from "./config.js";

const logger = pino();

async function main() {
  const db = await createDb();
  await runMigrations(db);
  const app = createApp(db);
  app.listen(config.PORT, () => {
    logger.info({ route: "startup", status: 200, duration: 0 }, "BriefReady server started");
  });
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "unknown startup error";
  logger.error({ errorCode: "INTERNAL", message }, "BriefReady server failed");
  process.exit(1);
});
