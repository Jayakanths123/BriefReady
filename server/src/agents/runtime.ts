import { z } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";
import type { Db } from "../db/connection.js";
import type { Block, LLMProvider, Msg, ToolDef } from "../llm/provider.js";
import { classifyProviderError, ProviderError, type RootCause } from "../llm/errors.js";

export type ToolCtx = {
  db: Db;
  requestId: string;
  runId: string;
  sources: Array<{ label: string; text: string }>;
  counters: { toolCalls: number; inputTokens: number; outputTokens: number };
};

export type ToolHandler = (args: unknown, ctx: ToolCtx) => Promise<unknown>;

export type RegisteredTool = {
  def: ToolDef;
  schema: z.ZodTypeAny;
  handler: ToolHandler;
};

export type AgentRuntimeOptions = {
  name: string;
  system: string;
  tools: Record<string, RegisteredTool>;
  ctx: ToolCtx;
  maxSteps: number;
  finishTool: "finish";
  runId: string;
  provider: LLMProvider;
  runMaxToolCalls: number;
  runMaxTokens: number;
};

export type AgentRuntimeResult =
  | { state: "finished"; summary?: string }
  | { state: "step_limit"; summary?: string; rootCause?: RootCause }
  | { state: "error"; summary?: string; rootCause?: RootCause };

export function providerToolDef(tool: RegisteredTool): ToolDef {
  const declared = tool.def.input_schema as Record<string, unknown> | undefined;
  if (declared && typeof declared === "object" && declared.properties) {
    return tool.def;
  }
  const json = zodToJsonSchema(tool.schema, { $refStrategy: "none" }) as Record<string, unknown>;
  delete json.$schema;
  return { ...tool.def, input_schema: json };
}

export async function runAgent(options: AgentRuntimeOptions): Promise<AgentRuntimeResult> {
  const messages: Msg[] = [];
  let nudged = false;
  let consecutiveInvalid = 0;
  let turns = 0;
  let attempts = 0;
  const maxAttempts = options.maxSteps * 3;

  while (turns < options.maxSteps) {
    if (options.ctx.counters.toolCalls >= options.runMaxToolCalls) {
      return { state: "step_limit" };
    }
    if (options.ctx.counters.inputTokens + options.ctx.counters.outputTokens >= options.runMaxTokens) {
      return { state: "step_limit" };
    }
    attempts += 1;
    if (attempts > maxAttempts) {
      return { state: "step_limit" };
    }

    const started = Date.now();
    let response;
    try {
      response = await options.provider.chat({
        system: `[[agent:${options.name}]]\n${options.system}`,
        messages,
        tools: Object.values(options.tools).map(providerToolDef),
        maxTokens: 4096,
        timeoutMs: 30000,
      });
    } catch (error) {
      const providerError = error instanceof ProviderError
        ? error
        : classifyProviderError(
            error,
            options.provider.providerId ?? "unknown",
            options.provider.modelId ?? "unknown",
          );
      await logStep(options, attempts, "model_call", null, "error", providerError.rootCause.code, started, 0, 0);
      return { state: "error", rootCause: providerError.rootCause };
    }
    turns += 1;
    const step = turns;

    options.ctx.counters.inputTokens += response.usage.input;
    options.ctx.counters.outputTokens += response.usage.output;
    await logStep(
      options,
      step,
      "model_call",
      null,
      "ok",
      null,
      started,
      response.usage.input,
      response.usage.output,
    );

    const toolUses = response.content.filter((block): block is Extract<ToolBlock, { type: "tool_use" }> =>
      block.type === "tool_use",
    );
    if (toolUses.length === 0) {
      if (!nudged) {
        nudged = true;
        const names = Object.keys(options.tools).join(", ");
        messages.push({
          role: "user",
          content: [{
            type: "text",
            text: `You must call one of your tools (${names}), then call finish.`,
          }],
        });
        continue;
      }
      return {
        state: "error",
        rootCause: {
          code: "TOOL_MALFORMED",
          provider: options.provider.providerId ?? "unknown",
          model: options.provider.modelId ?? "unknown",
          hint: "The model did not call a tool. Retry the analysis.",
        },
      };
    }

    messages.push({ role: "assistant", content: response.content });
    let finishedSummary: string | undefined;

    for (const toolUse of toolUses) {
      const tool = options.tools[toolUse.name];
      if (!tool) {
        consecutiveInvalid += 1;
        messages.push({
          role: "user",
          content: [{
            type: "tool_result",
            tool_use_id: toolUse.id,
            content: "Unknown tool",
            is_error: true,
          }],
        });
        if (consecutiveInvalid >= 3) return malformedResult(options);
        continue;
      }

      const parsed = tool.schema.safeParse(toolUse.input);
      if (!parsed.success) {
        consecutiveInvalid += 1;
        const message = parsed.error.issues
          .slice(0, 3)
          .map((issue) => `${issue.path.join(".") || "args"}: ${issue.message}`)
          .join("; ");
        messages.push({
          role: "user",
          content: [{
            type: "tool_result",
            tool_use_id: toolUse.id,
            content: message,
            is_error: true,
          }],
        });
        await logStep(
          options,
          step,
          "tool_call",
          toolUse.name,
          "rejected",
          "INVALID_TOOL_ARGS",
          started,
          0,
          0,
          toolUse.input,
        );
        if (consecutiveInvalid >= 3) return malformedResult(options);
        continue;
      }

      consecutiveInvalid = 0;
      options.ctx.counters.toolCalls += 1;
      if (options.ctx.counters.toolCalls > options.runMaxToolCalls) {
        return { state: "step_limit" };
      }

      try {
        const result = await tool.handler(parsed.data, options.ctx);
        if (toolUse.name === options.finishTool) {
          const summary = typeof (result as { summary?: unknown })?.summary === "string"
            ? (result as { summary: string }).summary
            : undefined;
          finishedSummary = summary;
          await logStep(
            options,
            step,
            "tool_call",
            toolUse.name,
            "ok",
            null,
            started,
            0,
            0,
            toolUse.input,
          );
          return { state: "finished", summary: finishedSummary };
        }

        messages.push({
          role: "user",
          content: [{
            type: "tool_result",
            tool_use_id: toolUse.id,
            content: JSON.stringify(result),
          }],
        });
        await logStep(
          options,
          step,
          "tool_call",
          toolUse.name,
          "ok",
          null,
          started,
          0,
          0,
          toolUse.input,
        );
      } catch {
        messages.push({
          role: "user",
          content: [{
            type: "tool_result",
            tool_use_id: toolUse.id,
            content: "Tool execution failed",
            is_error: true,
          }],
        });
        await logStep(
          options,
          step,
          "tool_call",
          toolUse.name,
          "error",
          "TOOL_ERROR",
          started,
          0,
          0,
          toolUse.input,
        );
      }
    }
  }

  return { state: "step_limit" };
}

type ToolBlock = Extract<Block, { type: "tool_use" }>;

function malformedResult(options: AgentRuntimeOptions): AgentRuntimeResult {
  return {
    state: "error",
    rootCause: {
      code: "TOOL_MALFORMED",
      provider: options.provider.providerId ?? "unknown",
      model: options.provider.modelId ?? "unknown",
      hint: "The model returned malformed tool calls. Retry the analysis.",
    },
  };
}

async function logStep(
  options: AgentRuntimeOptions,
  seq: number,
  kind: "model_call" | "tool_call" | "handoff" | "retry",
  tool: string | null,
  resultStatus: "ok" | "error" | "rejected",
  errorCode: string | null,
  started: number,
  inputTokens: number,
  outputTokens: number,
  args?: unknown,
) {
  await options.ctx.db.query(
    `insert into agent_steps(
      run_id,seq,agent,kind,tool,args_summary,result_status,error_code,duration_ms,
      input_tokens,output_tokens
    ) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [
      options.runId,
      seq,
      options.name,
      kind,
      tool,
      args === undefined ? null : summarizeArgs(tool, args),
      resultStatus,
      errorCode,
      Date.now() - started,
      inputTokens,
      outputTokens,
    ],
  );
}

function summarizeArgs(tool: string | null, args: unknown): string {
  if (!args || typeof args !== "object") return tool ? `${tool}: {}` : "{}";
  const summary = Object.entries(args as Record<string, unknown>).map(([key, value]) => {
    if (typeof value === "string") return `${key}:string:${value.length}`;
    if (typeof value === "number") return `${key}:number`;
    if (typeof value === "boolean") return `${key}:boolean`;
    if (Array.isArray(value)) return `${key}:array:${value.length}`;
    if (value && typeof value === "object") return `${key}:object`;
    return `${key}:${typeof value}`;
  });
  return `${tool ?? "unknown"}:{${summary.join(",")}}`;
}
