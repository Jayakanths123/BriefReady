import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

if (process.env.NODE_ENV !== "test") {
  dotenv.config({ path: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../.env") });
}

const configSchema = z.object({
  PORT: z.coerce.number().int().positive().default(4000),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DB_DRIVER: z.enum(["supabase", "pglite"]).default("pglite"),
  DATABASE_URL: z.string().optional().default(""),
  PGLITE_DIR: z.string().default("./data/pglite"),
  CORS_ORIGIN: z.string().default("http://localhost:3000"),
  LLM_PROVIDER: z.enum(["anthropic", "openai", "gemini", "mock"]).default("mock"),
  LLM_MODEL: z.string().optional().default(""),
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
if (config.LLM_PROVIDER === "anthropic" && !config.ANTHROPIC_API_KEY) {
  throw new Error("LLM_PROVIDER=anthropic requires ANTHROPIC_API_KEY");
}
if (config.LLM_PROVIDER === "openai" && !config.OPENAI_API_KEY) {
  throw new Error("LLM_PROVIDER=openai requires OPENAI_API_KEY");
}
if (config.LLM_PROVIDER === "gemini" && !config.GEMINI_API_KEY) {
  throw new Error("LLM_PROVIDER=gemini requires GEMINI_API_KEY");
}
