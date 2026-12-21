import type { GoogleGenAI, Interactions } from "@google/genai";
import type { Block, LLMProvider, Msg, ToolDef } from "./provider.js";
import { withRetry } from "./retry.js";
import { classifyProviderError, ProviderError } from "./errors.js";
import { config } from "../config.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toSteps(messages: Msg[]): Interactions.Step[] {
  const steps: Interactions.Step[] = [];
  const callNames = new Map<string, string>();

  for (const message of messages) {
    for (const block of message.content) {
      if (message.role === "user" && block.type === "text") {
        steps.push({ type: "user_input", content: [{ type: "text", text: block.text }] });
      } else if (message.role === "assistant" && block.type === "text") {
        steps.push({ type: "model_output", content: [{ type: "text", text: block.text }] });
      } else if (block.type === "tool_use") {
        if (!isRecord(block.input)) {
          throw new Error(`Gemini tool call ${block.name} returned non-object arguments`);
        }
        callNames.set(block.id, block.name);
        steps.push({
          type: "function_call",
          id: block.id,
          name: block.name,
          arguments: block.input,
          ...(block.thought_signature ? { signature: block.thought_signature } : {}),
        } as Interactions.FunctionCallStep);
      } else if (block.type === "tool_result") {
        steps.push({
          type: "function_result",
          call_id: block.tool_use_id,
          name: callNames.get(block.tool_use_id),
          result: block.content,
          is_error: block.is_error,
        });
      }
    }
  }

  if (steps[0]?.type !== "user_input") {
    steps.unshift({ type: "user_input", content: [{ type: "text", text: "Begin." }] });
  }

  return steps;
}

const dailyCalls = { day: "", count: 0 };
let activeCalls = 0;
const callQueue: Array<() => void> = [];

async function acquireSlot(model: string): Promise<void> {
  const today = new Date().toISOString().slice(0, 10);
  if (dailyCalls.day !== today) {
    dailyCalls.day = today;
    dailyCalls.count = 0;
  }
  if (dailyCalls.count >= config.LLM_DAILY_CALL_CAP) {
    throw new ProviderError({
      code: "RATE_LIMITED",
      provider: "gemini",
      model,
      hint: "The daily LLM call cap (LLM_DAILY_CALL_CAP) was reached. Try again tomorrow or switch provider.",
    });
  }
  if (activeCalls >= config.LLM_MAX_CONCURRENCY) {
    await new Promise<void>((resolve) => callQueue.push(resolve));
  }
  activeCalls += 1;
  dailyCalls.count += 1;
}

function releaseSlot(): void {
  activeCalls -= 1;
  callQueue.shift()?.();
}

export class GeminiProvider implements LLMProvider {
  readonly providerId = "gemini";
  readonly modelId: string;

  constructor(
    private readonly client: GoogleGenAI,
    model: string,
  ) {
    this.modelId = model;
  }

  async chat(req: {
    system: string;
    messages: Msg[];
    tools: ToolDef[];
    maxTokens: number;
    timeoutMs: number;
  }) {
    return withRetry(async () => {
      await acquireSlot(this.modelId);
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), req.timeoutMs);
      try {
        const result = await this.client.interactions.create({
          model: this.modelId,
          input: toSteps(req.messages),
          system_instruction: req.system,
          generation_config: { max_output_tokens: req.maxTokens },
          tools: req.tools.map((tool): Interactions.Function => ({
            type: "function",
            name: tool.name,
            description: tool.description,
            parameters: tool.input_schema,
          })),
        }, {
          timeout_ms: req.timeoutMs,
          fetch_options: { signal: controller.signal },
        });

        if (result.status === "failed") {
          const detail = result.errors?.find((entry) => typeof entry.message === "string")?.message
            ?? "Gemini interaction failed";
          throw classifyProviderError(new Error(detail), "gemini", this.modelId);
        }

        const content: Block[] = [];
        let pendingSignature: string | undefined;
        for (const step of result.steps) {
          if (step.type === "thought") {
            pendingSignature = step.signature ?? pendingSignature;
            continue;
          }
          if (step.type === "function_call") {
            content.push({
              type: "tool_use",
              id: step.id,
              name: step.name,
              input: step.arguments,
              ...(pendingSignature ? { thought_signature: pendingSignature } : {}),
            });
            pendingSignature = undefined;
          } else if (step.type === "model_output") {
            for (const part of step.content ?? []) {
              if (part.type === "text" && !(part as { thought?: boolean }).thought) {
                content.push({ type: "text", text: part.text });
              }
            }
          }
        }
        if (content.length === 0 && result.output_text) {
          content.push({ type: "text", text: result.output_text });
        }
        const hasToolCall = content.some((block) => block.type === "tool_use");

        return {
          content,
          stopReason: hasToolCall
            ? "tool_use" as const
            : result.status === "incomplete"
              ? "max_tokens" as const
              : "end_turn" as const,
          usage: {
            input: result.usage?.total_input_tokens ?? 0,
            output: result.usage?.total_output_tokens ?? 0,
          },
        };
      } catch (error) {
        throw classifyProviderError(error, "gemini", this.modelId);
      } finally {
        releaseSlot();
        clearTimeout(timeout);
      }
    }, config.MODEL_RETRIES);
  }
}
