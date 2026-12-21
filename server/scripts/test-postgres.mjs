import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

if (!process.env.TEST_DATABASE_URL) {
  console.error("Set TEST_DATABASE_URL to a disposable PostgreSQL database before running this script.");
  process.exit(1);
}

const vitestCli = fileURLToPath(new URL("../../node_modules/vitest/vitest.mjs", import.meta.url));
const result = spawnSync(process.execPath, [vitestCli, "run"], {
  stdio: "inherit",
  env: { ...process.env, BRIEFREADY_REQUIRE_POSTGRES: "1" },
});

process.exit(result.status ?? 1);
