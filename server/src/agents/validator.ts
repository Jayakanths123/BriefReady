import { z } from "zod";
import type { Db } from "../db/connection.js";
import type { LLMProvider } from "../llm/provider.js";
import type { RegisteredTool } from "./runtime.js";
import { runAgent } from "./runtime.js";
import { locateQuote } from "../domain/locator.js";
import { analyzeLanguage } from "../domain/language.js";
import { getItems, getItemByRef, updatePendingItem } from "../repos/items.js";
import { sharedPreamble } from "./prompts/preamble.js";

export async function runValidator(options: {
  db: Db;
  requestId: string;
  runId: string;
  provider: LLMProvider;
  sources: Array<{ label: string; text: string }>;
}) {
  const refSchema = z.object({ ref: z.string().regex(/^R\d+$/) });
  const supportSchema = z.object({
    ref: z.string().regex(/^R\d+$/),
    verdict: z.enum(["supports", "partial", "does_not_support"]),
    reason: z.string().min(1).max(250),
  });
  const correctionSchema = z.object({
    ref: z.string().regex(/^R\d+$/),
    newStatus: z.enum(["Confirmed", "Unclear", "Missing", "Excluded"]),
    reason: z.string().min(1),
  });

  const tools: Record<string, RegisteredTool> = {
    list_items: {
      def: { name: "list_items", description: "List pending items", input_schema: { type: "object" } },
      schema: z.object({ status: z.enum(["Confirmed", "Unclear", "Missing", "Excluded"]).optional() }),
      handler: async (_args, ctx) => {
        const items = await getItems(ctx.db, ctx.requestId);
        return items.filter((item) => item.review_state === "pending").map((item) => ({
          ref: item.ref,
          statement: item.statement,
          status: item.status,
          quote: item.quote,
          flags: item.flags,
        }));
      },
    },
    verify_quote: {
      def: { name: "verify_quote", description: "Verify a stored quote", input_schema: { type: "object", properties: { ref: { type: "string" } }, required: ["ref"] } },
      schema: refSchema,
      handler: async (args, ctx) => {
        const ref = (args as z.infer<typeof refSchema>).ref;
        const item = await getItemByRef(ctx.db, ctx.requestId, ref);
        if (!item || !item.quote) return { ok: false };
        const source = ctx.sources.find((entry) => entry.label === item.source_label);
        if (!source) return { ok: false };
        const located = locateQuote(source.text, item.quote);
        return {
          ok:
            located.found
            && located.start === item.start_offset
            && located.end === item.end_offset
            && source.text.slice(located.start, located.end) === item.quote,
        };
      },
    },
    check_language: {
      def: { name: "check_language", description: "Check language and suggested status", input_schema: { type: "object", properties: { ref: { type: "string" } }, required: ["ref"] } },
      schema: refSchema,
      handler: async (args, ctx) => {
        const ref = (args as z.infer<typeof refSchema>).ref;
        const item = await getItemByRef(ctx.db, ctx.requestId, ref);
        return item?.quote ? analyzeLanguage(item.quote) : { negation: [], condition: [], suggestedStatus: null };
      },
    },
    record_support_judgment: {
      def: { name: "record_support_judgment", description: "Record evidence support judgment", input_schema: { type: "object" } },
      schema: supportSchema,
      handler: async (args, ctx) => {
        const input = args as z.infer<typeof supportSchema>;
        const item = await getItemByRef(ctx.db, ctx.requestId, input.ref);
        if (!item) return { error: "ITEM_NOT_FOUND" };
        const flags = [...item.flags];
        if (input.verdict === "partial") flags.push("weak_support");
        if (input.verdict === "does_not_support") flags.push("unsupported", "blocked");
        await updatePendingItem(ctx.db, ctx.requestId, input.ref, { flags });
        return { ok: true, flags };
      },
    },
    apply_status_correction: {
      def: { name: "apply_status_correction", description: "Correct status using deterministic language", input_schema: { type: "object" } },
      schema: correctionSchema,
      handler: async (args, ctx) => {
        const input = args as z.infer<typeof correctionSchema>;
        const item = await getItemByRef(ctx.db, ctx.requestId, input.ref);
        if (!item?.quote) return { error: "RULE_REJECTED" };
        const language = analyzeLanguage(item.quote);
        const allowed =
          input.newStatus === language.suggestedStatus
          || (item.flags.includes("weak_support") && input.newStatus === "Unclear");
        if (!allowed) return { error: "RULE_REJECTED" };
        await updatePendingItem(ctx.db, ctx.requestId, input.ref, { status: input.newStatus });
        return { ok: true };
      },
    },
    request_reextract: {
      def: { name: "request_reextract", description: "Queue an item for re-extraction", input_schema: { type: "object" } },
      schema: z.object({
        ref: z.string().regex(/^R\d+$/),
        reason: z.string().min(1).max(250),
      }),
      handler: async (args, ctx) => {
        const input = args as { ref: string; reason: string };
        const item = await getItemByRef(ctx.db, ctx.requestId, input.ref);
        if (!item) return { error: "ITEM_NOT_FOUND" };
        const flags = [...item.flags];
        const attempts = flags.filter((flag) => flag === "needs_reextract").length;
        if (attempts >= 2) {
          flags.push("reextract_exhausted", "blocked");
        } else {
          flags.push("needs_reextract");
        }
        await updatePendingItem(ctx.db, ctx.requestId, input.ref, { flags });
        return attempts >= 2
          ? { rejected: true, flags }
          : { ok: true, flags };
      },
    },
    flag_item: {
      def: { name: "flag_item", description: "Add a named flag", input_schema: { type: "object" } },
      schema: z.object({ ref: z.string(), flag: z.string(), note: z.string().optional() }),
      handler: async (args, ctx) => {
        const input = args as { ref: string; flag: string; note?: string };
        const item = await getItemByRef(ctx.db, ctx.requestId, input.ref);
        if (!item) return { error: "ITEM_NOT_FOUND" };
        await updatePendingItem(ctx.db, ctx.requestId, input.ref, {
          flags: Array.from(new Set([...item.flags, input.flag])),
        });
        return { ok: true };
      },
    },
    finish: {
      def: { name: "finish", description: "Finish validation", input_schema: { type: "object", properties: { summary: { type: "string" } }, required: ["summary"] } },
      schema: z.object({ summary: z.string().min(1).max(1000) }),
      handler: async (args) => args,
    },
  };

  return runAgent({
    name: "validator",
    system: `${sharedPreamble}\n${options.sources.map((source) =>
      `<source id="${source.label}">${source.text.replace(/<\/source/gi, "<\\/source")}</source>`,
    ).join("\n")}\nVerify every pending item, then call finish.`,
    tools,
    ctx: {
      db: options.db,
      requestId: options.requestId,
      runId: options.runId,
      sources: options.sources,
      counters: { toolCalls: 0, inputTokens: 0, outputTokens: 0 },
    },
    maxSteps: 16,
    finishTool: "finish",
    runId: options.runId,
    provider: options.provider,
    runMaxToolCalls: 80,
    runMaxTokens: 120000,
  });
}
