import { z } from "zod";
import type { Db } from "../db/connection.js";
import type { LLMProvider } from "../llm/provider.js";
import type { RegisteredTool } from "./runtime.js";
import { runAgent } from "./runtime.js";
import { locateQuote } from "../domain/locator.js";
import { analyzeLanguage } from "../domain/language.js";
import { parseDate } from "../domain/dates.js";
import { getNextRef, insertPendingItem } from "../repos/items.js";
import { sharedPreamble } from "./prompts/preamble.js";

export async function runExtractor(options: {
  db: Db;
  requestId: string;
  runId: string;
  provider: LLMProvider;
  sources: Array<{ label: string; text: string }>;
}) {
  const readSource = z.object({ sourceLabel: z.string() });
  const locate = z.object({ sourceLabel: z.string(), quote: z.string() });
  const propose = z.object({
    statement: z.string().min(1).max(200),
    category: z.enum(["functional", "design", "schedule", "commercial", "technical", "content", "acceptance", "integration", "other"]),
    status: z.enum(["Confirmed", "Unclear", "Excluded"]),
    sourceLabel: z.string(),
    quote: z.string().min(3).max(300),
    rationale: z.string().max(300).optional(),
    related: z.array(z.string()).optional(),
  });

  const tools: Record<string, RegisteredTool> = {
    read_source: {
      def: { name: "read_source", description: "Read an original source", input_schema: { type: "object", properties: { sourceLabel: { type: "string" } }, required: ["sourceLabel"] } },
      schema: readSource,
      handler: async (args, ctx) => {
        const source = ctx.sources.find((entry) => entry.label === (args as z.infer<typeof readSource>).sourceLabel);
        return source ? { label: source.label, length: source.text.length, text: source.text } : { error: "SOURCE_NOT_FOUND" };
      },
    },
    locate_quote: {
      def: { name: "locate_quote", description: "Locate a quote exactly", input_schema: { type: "object", properties: { sourceLabel: { type: "string" }, quote: { type: "string" } }, required: ["sourceLabel", "quote"] } },
      schema: locate,
      handler: async (args, ctx) => {
        const input = args as z.infer<typeof locate>;
        const source = ctx.sources.find((entry) => entry.label === input.sourceLabel);
        if (!source) return { found: false };
        return locateQuote(source.text, input.quote);
      },
    },
    propose_item: {
      def: { name: "propose_item", description: "Propose a pending requirement", input_schema: { type: "object" } },
      schema: propose,
      handler: async (args, ctx) => {
        const input = args as z.infer<typeof propose>;
        const source = ctx.sources.find((entry) => entry.label === input.sourceLabel);
        if (!source) return { error: "SOURCE_NOT_FOUND" };
        const location = locateQuote(source.text, input.quote);
        if (!location.found) return { error: "QUOTE_NOT_FOUND" };
        if (location.exact.length < 3) return { error: "QUOTE_TOO_SHORT" };

        const language = analyzeLanguage(location.exact);
        const flags: string[] = [];
        let status = input.status;
        if (location.occurrences > 1) flags.push("multiple_occurrences");
        if (location.matchType === "normalized") flags.push("normalized_match");
        if (language.negation.length > 0) {
          flags.push("negation_conflict", "status_forced_by_rule");
          status = "Excluded";
        } else if (language.condition.length > 0) {
          flags.push("condition_conflict", "status_forced_by_rule");
          status = "Unclear";
        }
        if (input.category === "schedule") {
          const parsed = parseDate(location.exact);
          if (parsed.kind === "month" || parsed.kind === "relative") {
            flags.push("vague_date");
            if (status === "Confirmed") {
              flags.push("status_forced_by_rule");
              status = "Unclear";
            }
          }
        }

        const ref = await getNextRef(ctx.db, ctx.requestId);
        await insertPendingItem(ctx.db, {
          requestId: ctx.requestId,
          ref,
          statement: input.statement,
          category: input.category,
          status,
          sourceLabel: input.sourceLabel,
          quote: location.exact,
          startOffset: location.start,
          endOffset: location.end,
          rationale: input.rationale ?? "Extracted from the client source.",
          flags,
        });
        return { ref, start: location.start, end: location.end, flags, finalStatus: status };
      },
    },
    finish: {
      def: { name: "finish", description: "Finish extraction", input_schema: { type: "object", properties: { summary: { type: "string" } }, required: ["summary"] } },
      schema: z.object({ summary: z.string().min(1).max(1000) }),
      handler: async (args) => args,
    },
  };

  return runAgent({
    name: "extractor",
    system: `${sharedPreamble}\n<source id="${options.sources[0]?.label ?? "S1"}">${options.sources.map((source) =>
      source.text.replace(/<\/source/gi, "<\\/source"),
    ).join("\n")}</source>\nRead the source, extract requirements, and call finish.`,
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
