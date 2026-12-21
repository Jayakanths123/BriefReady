import type { GoogleGenAI, Interactions } from "@google/genai";
import type { Block, LLMProvider, Msg, ToolDef } from "./provider.js";
import { withRetry } from "./retry.js";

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
        });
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

  return steps;
}

export class GeminiProvider implements LLMProvider {
  constructor(
    private readonly client: GoogleGenAI,
    private readonly model: string,
  ) {}

  async chat(req: {
    system: string;
    messages: Msg[];
    tools: ToolDef[];
    maxTokens: number;
    timeoutMs: number;
  }) {
    return withRetry(async () => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), req.timeoutMs);
      try {
        const result = await this.client.interactions.create({
          model: this.model,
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
          throw new Error("Gemini interaction failed");
        }

        const content: Block[] = [];
        for (const step of result.steps) {
          if (step.type === "function_call") {
            content.push({
              type: "tool_use",
              id: step.id,
              name: step.name,
              input: step.arguments,
            });
          } else if (step.type === "model_output") {
            for (const part of step.content ?? []) {
              if (part.type === "text") content.push({ type: "text", text: part.text });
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
      } finally {
        clearTimeout(timeout);
      }
    }, 1);
  }
}
