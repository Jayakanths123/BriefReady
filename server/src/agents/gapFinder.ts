import { z } from "zod";
import type { Db } from "../db/connection.js";
import type { LLMProvider } from "../llm/provider.js";
import type { RegisteredTool } from "./runtime.js";
import { runAgent } from "./runtime.js";
import { getItems, getNextRef, insertMissingItem } from "../repos/items.js";
import { sharedPreamble } from "./prompts/preamble.js";

export async function runGapFinder(options: {
  db: Db;
  requestId: string;
  runId: string;
  provider: LLMProvider;
  sources: Array<{ label: string; text: string }>;
}) {
  const checklist = {
    acceptance_criteria: "what done means",
    content_owner: "who supplies text, photos and product data",
    hosting_domain: "hosting, domain, accounts",
    budget: "budget range",
    audience: "target users",
    platform: "devices, browsers, languages",
    integrations: "third-party tools",
    maintenance: "support after launch",
    legal_privacy: "policies, cookies, data handling",
    order_handling: "how orders or enquiries are handled",
    seo_analytics: "SEO and analytics",
    design_references: "reference sites or brand assets",
  };

  const tools: Record<string, RegisteredTool> = {
    list_items: {
      def: { name: "list_items", description: "List current items", input_schema: { type: "object" } },
      schema: z.object({}),
      handler: async (_args, ctx) => getItems(ctx.db, ctx.requestId),
    },
    read_source: {
      def: { name: "read_source", description: "Read an original source", input_schema: { type: "object", properties: { sourceLabel: { type: "string" } }, required: ["sourceLabel"] } },
      schema: z.object({ sourceLabel: z.string() }),
      handler: async (args, ctx) => ctx.sources.find((source) =>
        source.label === (args as { sourceLabel: string }).sourceLabel,
      ) ?? { error: "SOURCE_NOT_FOUND" },
    },
    get_checklist: {
      def: { name: "get_checklist", description: "Get the missing-information checklist", input_schema: { type: "object" } },
      schema: z.object({}),
      handler: async () => checklist,
    },
    propose_missing_item: {
      def: { name: "propose_missing_item", description: "Propose a pending Missing item", input_schema: { type: "object" } },
      schema: z.object({
        checklistKey: z.string(),
        statement: z.string().min(1).max(200),
        category: z.enum(["functional", "design", "schedule", "commercial", "technical", "content", "acceptance", "integration", "other"]),
        reason: z.string().min(15).max(300),
        related: z.array(z.string()).optional(),
      }),
      handler: async (args, ctx) => {
        const input = args as z.infer<z.ZodObject<{
          checklistKey: z.ZodString;
          statement: z.ZodString;
          category: z.ZodEnum<["functional","design","schedule","commercial","technical","content","acceptance","integration","other"]>;
          reason: z.ZodString;
          related: z.ZodOptional<z.ZodArray<z.ZodString>>;
        }>>;
        const items = await getItems(ctx.db, ctx.requestId);
        if (items.filter((item) => item.status === "Missing").length >= 6) return { error: "MISSING_LIMIT" };
        if (items.some((item) => item.statement === input.statement)) return { error: "DUPLICATE_MISSING" };
        const ref = await getNextRef(ctx.db, ctx.requestId);
        await insertMissingItem(ctx.db, {
          requestId: ctx.requestId,
          ref,
          statement: input.statement,
          category: input.category,
          rationale: input.reason,
        });
        return { ref };
      },
    },
    finish: {
      def: { name: "finish", description: "Finish gap finding", input_schema: { type: "object", properties: { summary: { type: "string" } }, required: ["summary"] } },
      schema: z.object({ summary: z.string().min(1).max(1000) }),
      handler: async (args) => args,
    },
  };

  return runAgent({
    name: "gap_finder",
    system: `${sharedPreamble}\n${options.sources.map((source) =>
      `<source id="${source.label}">${source.text.replace(/<\/source/gi, "<\\/source")}</source>`,
    ).join("\n")}\nCompare the source against the checklist and propose only genuine gaps.`,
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
