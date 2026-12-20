import { z } from "zod";
import type { Db } from "../db/connection.js";
import type { LLMProvider } from "../llm/provider.js";
import type { RegisteredTool } from "./runtime.js";
import { runAgent } from "./runtime.js";
import { getItems, updatePendingItem } from "../repos/items.js";
import { validateRisk } from "../domain/risk.js";
import { sharedPreamble } from "./prompts/preamble.js";

export async function runRisk(options: {
  db: Db;
  requestId: string;
  runId: string;
  provider: LLMProvider;
  sources: Array<{ label: string; text: string }>;
}) {
  const scoreSchema = z.object({
    ref: z.string().regex(/^R\d+$/),
    s: z.number().int().min(0).max(2),
    t: z.number().int().min(0).max(2),
    c: z.number().int().min(0).max(2),
    d: z.number().int().min(0).max(2),
    reasons: z.object({
      s: z.string().min(8),
      t: z.string().min(8),
      c: z.string().min(8),
      d: z.string().min(8),
    }),
  });

  const tools: Record<string, RegisteredTool> = {
    list_open_items: {
      def: { name: "list_open_items", description: "List open items", input_schema: { type: "object" } },
      schema: z.object({}),
      handler: async (_args, ctx) => {
        const items = await getItems(ctx.db, ctx.requestId);
        return items.filter((item) =>
          (item.status === "Unclear" || item.status === "Missing") && item.risk === null,
        );
      },
    },
    submit_scores: {
      def: { name: "submit_scores", description: "Submit risk scores", input_schema: { type: "object" } },
      schema: scoreSchema,
      handler: async (args, ctx) => {
        const input = args as z.infer<typeof scoreSchema>;
        const risk = validateRisk({
          s: input.s as 0 | 1 | 2,
          t: input.t as 0 | 1 | 2,
          c: input.c as 0 | 1 | 2,
          d: input.d as 0 | 1 | 2,
          reasons: input.reasons,
        });
        if (!risk) return { error: "INVALID_RISK" };
        await updatePendingItem(ctx.db, ctx.requestId, input.ref, { risk });
        return { ref: input.ref, ...risk };
      },
    },
    finish: {
      def: { name: "finish", description: "Finish risk scoring", input_schema: { type: "object", properties: { summary: { type: "string" } }, required: ["summary"] } },
      schema: z.object({ summary: z.string().min(1).max(1000) }),
      handler: async (args) => args,
    },
  };

  return runAgent({
    name: "risk",
    system: `${sharedPreamble}\n${options.sources.map((source) =>
      `<source id="${source.label}">${source.text.replace(/<\/source/gi, "<\\/source")}</source>`,
    ).join("\n")}\nScore every open item on scope, schedule, commercial and dependency.`,
    tools,
    ctx: {
      db: options.db,
      requestId: options.requestId,
      runId: options.runId,
      sources: options.sources,
      counters: { toolCalls: 0, inputTokens: 0, outputTokens: 0 },
    },
    maxSteps: 12,
    finishTool: "finish",
    runId: options.runId,
    provider: options.provider,
    runMaxToolCalls: 80,
    runMaxTokens: 120000,
  });
}
