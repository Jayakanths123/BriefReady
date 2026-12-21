import dotenv from "dotenv";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

if (process.env.NODE_ENV !== "test") {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, "../../.env"),
    path.resolve(here, "../../../../.env"),
    path.resolve(process.cwd(), ".env"),
    path.resolve(process.cwd(), "../.env"),
  ];
  const envFile = candidates.find((candidate) => fs.existsSync(candidate));
  if (envFile) dotenv.config({ path: envFile });
}

const configSchema = z.object({
  PORT: z.coerce.number().int().positive().default(4000),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DB_DRIVER: z.enum(["supabase", "pglite"]).default("pglite"),
  DATABASE_URL: z.string().optional().default(""),
  PGLITE_DIR: z.string().default("./data/pglite"),
  CORS_ORIGIN: z.string().default("http://localhost:3000"),
  LLM_PROVIDER: z.enum(["anthropic", "openai", "gemini", "mock", "rules"]).default("mock"),
  LLM_MODEL: z.string().optional().default(""),
  LLM_TOOL_MODE: z.enum(["native", "json_action"]).default("native"),
  LLM_MAX_CONCURRENCY: z.coerce.number().int().positive().default(1),
  LLM_DAILY_CALL_CAP: z.coerce.number().int().positive().default(500),
  ANTHROPIC_API_KEY: z.string().optional().default(""),
  OPENAI_API_KEY: z.string().optional().default(""),
  GEMINI_API_KEY: z.string().optional().default(""),
  MAX_INPUT_CHARS: z.coerce.number().int().positive().default(6000),
  MODEL_TIMEOUT_MS: z.coerce.number().int().positive().default(30000),
  MODEL_RETRIES: z.coerce.number().int().nonnegative().default(1),
  AGENT_MAX_STEPS: z.coerce.number().int().positive().default(8),
  ORCHESTRATOR_MAX_STEPS: z.coerce.number().int().positive().default(12),
  RUN_MAX_TOOL_CALLS: z.coerce.number().int().positive().default(80),
  RUN_MAX_TOKENS: z.coerce.number().int().positive().default(120000),
});

export const config = configSchema.parse(process.env);

if (config.DB_DRIVER === "supabase" && !config.DATABASE_URL) {
  throw new Error("DB_DRIVER=supabase requires DATABASE_URL");
}
