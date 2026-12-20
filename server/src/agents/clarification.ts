import { z } from "zod";
import type { Db } from "../db/connection.js";
import type { LLMProvider } from "../llm/provider.js";
import type { RegisteredTool } from "./runtime.js";
import { runAgent } from "./runtime.js";
import { getItems } from "../repos/items.js";
import { sharedPreamble } from "./prompts/preamble.js";

export async function runClarification(options: {
  db: Db;
  requestId: string;
  runId: string;
  provider: LLMProvider;
  sources: Array<{ label: string; text: string }>;
}) {
  const draftSchema = z.object({
    ref: z.string().regex(/^R\d+$/),
    question: z.string().min(10).max(240).refine((value) => value.trim().endsWith("?"), "Question must end with a question mark"),
  });

  const tools: Record<string, RegisteredTool> = {
    get_ranked_open_items: {
      def: { name: "get_ranked_open_items", description: "Get ranked open items", input_schema: { type: "object" } },
      schema: z.object({}),
      handler: async (_args, ctx) => {
        const items = await getItems(ctx.db, ctx.requestId);
        const ranked = (
          items
            .filter((item) => item.status === "Unclear" || item.status === "Missing")
            .filter((item) => item.risk !== null)
            .map((item) => ({
              ref: item.ref,
              risk: item.risk as { total:number;t:number },
            }))
        ).sort((a,b) => b.risk.total-a.risk.total || b.risk.t-a.risk.t ||
          Number(a.ref.slice(1))-Number(b.ref.slice(1)));
        return ranked;
      },
    },
    draft_question: {
      def: { name: "draft_question", description: "Draft one neutral question", input_schema: { type: "object" } },
      schema: draftSchema,
      handler: async (args, ctx) => {
        const input = args as z.infer<typeof draftSchema>;
        if (/why didn't you/i.test(input.question)) return { error: "LEADING_LANGUAGE" };
        const items = await getItems(ctx.db, ctx.requestId);
        const item = items.find((entry) => entry.ref === input.ref);
        if (!item?.risk) return { error: "UNSCORED_ITEM" };
        const existing = await ctx.db.query<{ id: number }>(
          "select id from questions where request_id=$1 and ref=$2",
          [ctx.requestId, input.ref],
        );
        const ranked = (
          items
            .filter((entry) => entry.status === "Unclear" || entry.status === "Missing")
            .filter((entry) => entry.risk !== null)
            .map((entry) => ({
              ref: entry.ref,
              risk: entry.risk as { total:number;t:number },
            }))
        ).sort((a,b) => b.risk.total-a.risk.total || b.risk.t-a.risk.t ||
          Number(a.ref.slice(1))-Number(b.ref.slice(1)));
        const rank = ranked.findIndex((entry) => entry.ref === input.ref) + 1;
        const risk = item.risk as { total:number; band:"Low"|"Medium"|"High" };
        if (existing.rows.length > 0) {
          await ctx.db.query(
            "update questions set text=$3,rank=$4,total=$5,band=$6 where request_id=$1 and ref=$2",
            [ctx.requestId, input.ref, input.question, rank, risk.total, risk.band],
          );
        } else {
          await ctx.db.query(
            `insert into questions(request_id,ref,text,rank,total,band,run_id)
             values($1,$2,$3,$4,$5,$6,$7)`,
            [ctx.requestId, input.ref, input.question, rank, risk.total, risk.band, ctx.runId],
          );
        }
        return { ok: true };
      },
    },
    finish: {
      def: { name: "finish", description: "Finish clarification", input_schema: { type: "object", properties: { summary: { type: "string" } }, required: ["summary"] } },
      schema: z.object({ summary: z.string().min(1).max(1000) }),
      handler: async (args) => args,
    },
  };

  const result = await runAgent({
    name: "clarification",
    system: `${sharedPreamble}\n${options.sources.map((source) =>
      `<source id="${source.label}">${source.text.replace(/<\/source/gi, "<\\/source")}</source>`,
    ).join("\n")}\nDraft one short neutral question per open item.`,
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
  return result;
}
