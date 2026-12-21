import { z } from "zod";
import type { Db } from "../db/connection.js";
import type { LLMProvider } from "../llm/provider.js";
import type { RegisteredTool, ToolCtx } from "./runtime.js";
import { runAgent } from "./runtime.js";
import { getItems } from "../repos/items.js";
import { locateQuote } from "../domain/locator.js";
import { insertProposal } from "../repos/proposals.js";
import { sharedPreamble } from "./prompts/preamble.js";
import { analyzeLanguage } from "../domain/language.js";
import { compareDates, parseDate } from "../domain/dates.js";
import { validateItem } from "../domain/statusRules.js";

async function getCurrentVersion(ctx: ToolCtx): Promise<number> {
  const request = await ctx.db.query<{ current_version: number }>(
    "select current_version from requests where id=$1",
    [ctx.requestId],
  );
  return Number(request.rows[0]?.current_version ?? 0);
}

function getApprovedItem(
  items: Awaited<ReturnType<typeof getItems>>,
  ref: string,
) {
  return items.filter((item) =>
    item.ref === ref && (item.review_state === "approved" || item.review_state === "edited"),
  ).at(-1);
}

export async function runReply(options: {
  db: Db;
  requestId: string;
  runId: string;
  provider: LLMProvider;
  sources: Array<{ label: string; text: string }>;
}) {
  const tools: Record<string, RegisteredTool> = {
    get_current_ledger: {
      def: { name: "get_current_ledger", description: "Get the latest approved ledger", input_schema: { type: "object" } },
      schema: z.object({}),
      handler: async (_args, ctx) => {
        const items = await getItems(ctx.db, ctx.requestId);
        const latestByRef = new Map<string, (typeof items)[number]>();
        for (const item of items) {
          if (item.review_state === "approved" || item.review_state === "edited") {
            latestByRef.set(item.ref, item);
          }
        }
        return Array.from(latestByRef.values()).map((item) => ({
          ref: item.ref,
          statement: item.statement,
          status: item.status,
          quote: item.quote,
          source_label: item.source_label,
        }));
      },
    },
    read_source: {
      def: { name: "read_source", description: "Read a reply source", input_schema: { type: "object" } },
      schema: z.object({ sourceLabel: z.string() }),
      handler: async (args, ctx) => ctx.sources.find((source) =>
        source.label === (args as { sourceLabel: string }).sourceLabel,
      ) ?? { error: "SOURCE_NOT_FOUND" },
    },
    locate_quote: {
      def: { name: "locate_quote", description: "Locate reply quote", input_schema: { type: "object" } },
      schema: z.object({ sourceLabel: z.string(), quote: z.string().min(3).max(300) }),
      handler: async (args, ctx) => {
        const input = args as { sourceLabel: string; quote: string };
        const source = ctx.sources.find((entry) => entry.label === input.sourceLabel);
        return source ? locateQuote(source.text, input.quote) : { found: false };
      },
    },
    detect_conflict: {
      def: { name: "detect_conflict", description: "Check an approved item for date or polarity conflict", input_schema: { type: "object" } },
      schema: z.object({
        ref: z.string().regex(/^R\d+$/),
        sourceLabel: z.string(),
        quote: z.string().min(3).max(300),
      }),
      handler: async (args, ctx) => {
        const input = args as { ref: string; sourceLabel: string; quote: string };
        const source = ctx.sources.find((entry) => entry.label === input.sourceLabel);
        if (!source) return { error: "SOURCE_NOT_FOUND" };
        const location = locateQuote(source.text, input.quote);
        if (!location.found) return { error: "QUOTE_NOT_FOUND" };
        const ledger = await getItems(ctx.db, ctx.requestId);
        const before = ledger
          .filter((item) => item.ref === input.ref &&
            (item.review_state === "approved" || item.review_state === "edited"))
          .at(-1);
        if (!before) return { error: "REF_NOT_IN_APPROVED_LEDGER" };
        const previousDate = parseDate(before.quote ?? "");
        const replyDate = parseDate(location.exact);
        if (compareDates(previousDate, replyDate) === "different") {
          return {
            conflict: true,
            kind: "date",
            detail: `The approved item refers to ${previousDate.iso}, while this reply refers to ${replyDate.iso}.`,
          };
        }
        const previousNegated = analyzeLanguage(before.quote ?? "").negation.length > 0;
        const replyNegated = analyzeLanguage(location.exact).negation.length > 0;
        if (previousNegated !== replyNegated) {
          return {
            conflict: true,
            kind: "polarity",
            detail: "The reply reverses whether this requirement is included.",
          };
        }
        return { conflict: false, kind: "none", detail: "No date or polarity conflict was detected." };
      },
    },
    propose_change: {
      def: { name: "propose_change", description: "Propose an item status change", input_schema: { type: "object" } },
      schema: z.object({
        ref: z.string().regex(/^R\d+$/),
        newStatus: z.enum(["Confirmed", "Unclear", "Missing", "Excluded"]),
        newStatement: z.string().optional(),
        sourceLabel: z.string(),
        quote: z.string().min(3).max(300),
        rationale: z.string().max(300),
      }),
      handler: async (args, ctx) => {
        const input = args as {
          ref: string;
          newStatus: "Confirmed" | "Unclear" | "Missing" | "Excluded";
          newStatement?: string;
          sourceLabel: string;
          quote: string;
          rationale: string;
        };
        const source = ctx.sources.find((entry) => entry.label === input.sourceLabel);
        if (!source) return { error: "SOURCE_NOT_FOUND" };
        const location = locateQuote(source.text, input.quote);
        if (!location.found) return { error: "QUOTE_NOT_FOUND" };
        const ledger = await getItems(ctx.db, ctx.requestId);
        const before = ledger
          .filter((item) => item.ref === input.ref &&
            (item.review_state === "approved" || item.review_state === "edited"))
          .at(-1);
        if (!before) return { error: "REF_NOT_IN_APPROVED_LEDGER" };
        if (
          input.newStatus === "Confirmed"
          && before.category === "schedule"
          && parseDate(location.exact).kind !== "full"
        ) {
          return { error: "FULL_DATE_REQUIRED" };
        }
        const candidate = {
          id: before.id,
          requestId: before.request_id,
          ref: before.ref,
          revision: before.revision + 1,
          statement: input.newStatement ?? before.statement,
          category: before.category,
          status: input.newStatus,
          sourceLabel: input.sourceLabel,
          quote: location.exact,
          startOffset: location.start,
          endOffset: location.end,
          evidenceType: "quote" as const,
          rationale: input.rationale,
          flags: [],
          related: [],
          risk: null,
          reviewState: "pending" as const,
          createdBy: "agent:reply",
          createdAt: new Date().toISOString(),
        };
        const validation = validateItem(candidate, [{ label: source.label, text: source.text }]);
        if (!validation.ok) return { error: validation.errors.join("; ") };
        const status = validation.forcedStatus ?? input.newStatus;
        const request = await ctx.db.query<{ current_version: number }>(
          "select current_version from requests where id=$1",
          [ctx.requestId],
        );
        await insertProposal(ctx.db, {
          requestId: ctx.requestId,
          kind: "change_item",
          ref: input.ref,
          payload: {
            before: {
              statement: before.statement,
              status: before.status,
              quote: before.quote,
            },
            after: {
              statement: input.newStatement ?? before.statement,
              category: before.category,
              status,
              quote: location.exact,
              source_label: input.sourceLabel,
              start_offset: location.start,
              end_offset: location.end,
            },
          },
          sourceLabel: input.sourceLabel,
          quote: location.exact,
          startOffset: location.start,
          endOffset: location.end,
          rationale: input.rationale,
          baseVersion: Number(request.rows[0]?.current_version ?? 0),
        });
        return { ok: true, ref: input.ref };
      },
    },
    propose_new_item: {
      def: { name: "propose_new_item", description: "Propose a new item", input_schema: { type: "object" } },
      schema: z.object({
        statement: z.string().min(1).max(200),
        category: z.enum(["functional", "design", "schedule", "commercial", "technical", "content", "acceptance", "integration", "other"]),
        status: z.enum(["Confirmed", "Unclear", "Excluded"]),
        sourceLabel: z.string(),
        quote: z.string().min(3).max(300),
        rationale: z.string().min(1).max(300),
      }),
      handler: async (args, ctx) => {
        const input = args as {
          statement: string;
          category: "functional" | "design" | "schedule" | "commercial" | "technical" | "content" | "acceptance" | "integration" | "other";
          status: "Confirmed" | "Unclear" | "Excluded";
          sourceLabel: string;
          quote: string;
          rationale: string;
        };
        const source = ctx.sources.find((entry) => entry.label === input.sourceLabel);
        if (!source) return { error: "SOURCE_NOT_FOUND" };
        const location = locateQuote(source.text, input.quote);
        if (!location.found) return { error: "QUOTE_NOT_FOUND" };
        const candidate = {
          id: "proposal",
          requestId: ctx.requestId,
          ref: "R1",
          revision: 1,
          statement: input.statement,
          category: input.category,
          status: input.status,
          sourceLabel: input.sourceLabel,
          quote: location.exact,
          startOffset: location.start,
          endOffset: location.end,
          evidenceType: "quote" as const,
          rationale: input.rationale,
          flags: [],
          related: [],
          risk: null,
          reviewState: "pending" as const,
          createdBy: "agent:reply",
          createdAt: new Date().toISOString(),
        };
        const validation = validateItem(candidate, [{ label: source.label, text: source.text }]);
        if (!validation.ok) return { error: validation.errors.join("; ") };
        const requestVersion = await getCurrentVersion(ctx);
        await insertProposal(ctx.db, {
          requestId: ctx.requestId,
          kind: "add_item",
          ref: null,
          payload: {
            after: {
              statement: input.statement,
              category: input.category,
              status: validation.forcedStatus ?? input.status,
              quote: location.exact,
              source_label: input.sourceLabel,
              start_offset: location.start,
              end_offset: location.end,
            },
          },
          sourceLabel: input.sourceLabel,
          quote: location.exact,
          startOffset: location.start,
          endOffset: location.end,
          rationale: input.rationale,
          baseVersion: requestVersion,
        });
        return { ok: true, kind: "add_item" };
      },
    },
    flag_conflict: {
      def: { name: "flag_conflict", description: "Create a conflict proposal", input_schema: { type: "object" } },
      schema: z.object({
        ref: z.string().regex(/^R\d+$/),
        sourceLabel: z.string(),
        quote: z.string().min(3).max(300),
        description: z.string().min(1).max(300),
      }),
      handler: async (args, ctx) => {
        const input = args as { ref: string; sourceLabel: string; quote: string; description: string };
        const source = ctx.sources.find((entry) => entry.label === input.sourceLabel);
        if (!source) return { error: "SOURCE_NOT_FOUND" };
        const location = locateQuote(source.text, input.quote);
        if (!location.found) return { error: "QUOTE_NOT_FOUND" };
        const items = await getItems(ctx.db, ctx.requestId);
        const before = getApprovedItem(items, input.ref);
        if (!before) return { error: "REF_NOT_IN_APPROVED_LEDGER" };
        await insertProposal(ctx.db, {
          requestId: ctx.requestId,
          kind: "conflict",
          ref: input.ref,
          payload: {
            before: { statement: before.statement, status: before.status, quote: before.quote },
            description: input.description,
          },
          sourceLabel: input.sourceLabel,
          quote: location.exact,
          startOffset: location.start,
          endOffset: location.end,
          rationale: input.description,
          baseVersion: await getCurrentVersion(ctx),
        });
        return { ok: true, kind: "conflict" };
      },
    },
    mark_repeat: {
      def: { name: "mark_repeat", description: "Create a repeat proposal", input_schema: { type: "object" } },
      schema: z.object({
        ref: z.string().regex(/^R\d+$/),
        sourceLabel: z.string(),
        quote: z.string().min(3).max(300),
      }),
      handler: async (args, ctx) => {
        const input = args as { ref: string; sourceLabel: string; quote: string };
        const source = ctx.sources.find((entry) => entry.label === input.sourceLabel);
        if (!source) return { error: "SOURCE_NOT_FOUND" };
        const location = locateQuote(source.text, input.quote);
        if (!location.found) return { error: "QUOTE_NOT_FOUND" };
        const items = await getItems(ctx.db, ctx.requestId);
        const before = getApprovedItem(items, input.ref);
        if (!before) return { error: "REF_NOT_IN_APPROVED_LEDGER" };
        await insertProposal(ctx.db, {
          requestId: ctx.requestId,
          kind: "repeat",
          ref: input.ref,
          payload: {
            before: { statement: before.statement, status: before.status, quote: before.quote },
          },
          sourceLabel: input.sourceLabel,
          quote: location.exact,
          startOffset: location.start,
          endOffset: location.end,
          rationale: "The reply repeats an existing approved requirement.",
          baseVersion: await getCurrentVersion(ctx),
        });
        return { ok: true, kind: "repeat" };
      },
    },
    finish: {
      def: { name: "finish", description: "Finish reply analysis", input_schema: { type: "object", properties: { summary: { type: "string" } }, required: ["summary"] } },
      schema: z.object({ summary: z.string().min(1).max(1000) }),
      handler: async (args) => args,
    },
  };

  return runAgent({
    name: "reply",
    system: `${sharedPreamble}\n${options.sources.map((source) =>
      `<source id="${source.label}">${source.text.replace(/<\/source/gi, "<\\/source")}</source>`,
    ).join("\n")}\nCompare the reply with the approved ledger.`,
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
