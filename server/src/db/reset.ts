import { config } from "../config.js";

if (config.DB_DRIVER !== "pglite") {
  console.error("db:reset is allowed only with DB_DRIVER=pglite");
  process.exit(1);
}

console.log("PGlite reset is performed by deleting PGLITE_DIR after stopping the server.");
