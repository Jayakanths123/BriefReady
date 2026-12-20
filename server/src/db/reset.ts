import { config } from "../config.js";
import fs from "node:fs/promises";

if (config.DB_DRIVER !== "pglite") {
  console.error("db:reset is allowed only with DB_DRIVER=pglite");
  process.exit(1);
}

await fs.rm(config.PGLITE_DIR, { recursive: true, force: true });
console.log(JSON.stringify({ reset: "pglite", state: "success" }));
