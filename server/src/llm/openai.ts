import OpenAI from "openai";
import type { Block, LLMProvider, ToolDef } from "./provider.js";
import { withRetry } from "./retry.js";
import { classifyProviderError } from "./errors.js";
import { config } from "../config.js";

export class OpenAIProvider implements LLMProvider {
  readonly providerId = "openai";
  readonly modelId: string;

  constructor(
    private readonly client: OpenAI,
    model: string,
  ) {
    this.modelId = model;
  }

  async chat(req: {
    system: string;
    messages: Array<{ role: "user" | "assistant"; content: Block[] }>;
    tools: ToolDef[];
    maxTokens: number;
    timeoutMs: number;
  }) {
    return withRetry(async () => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), req.timeoutMs);
      try {
        const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
          { role: "system", content: req.system },
          ...req.messages.map((message) => ({
            role: message.role,
            content: message.content
              .filter((block): block is { type: "text"; text: string } => block.type === "text")
              .map((block) => block.text)
              .join("\n"),
          })) as OpenAI.Chat.Completions.ChatCompletionMessageParam[],
        ];
        const result = await this.client.chat.completions.create({
          model: this.modelId,
          messages,
          tools: req.tools.map((tool) => ({
            type: "function",
            function: {
              name: tool.name,
              description: tool.description,
              parameters: tool.input_schema as Record<string, unknown>,
            },
          })),
          max_tokens: req.maxTokens,
        }, { signal: controller.signal });

        const choice = result.choices[0];
        const content: Block[] = (choice.message.tool_calls ?? []).map((call) => ({
          type: "tool_use",
          id: call.id,
          name: call.function.name,
          input: JSON.parse(call.function.arguments),
        }));
        if (content.length === 0 && choice.message.content) {
          content.push({ type: "text", text: choice.message.content });
        }
        return {
          content,
          stopReason: content.some((block) => block.type === "tool_use")
            ? "tool_use" as const
            : choice.finish_reason === "length"
              ? "max_tokens" as const
              : "end_turn" as const,
          usage: {
            input: result.usage?.prompt_tokens ?? 0,
            output: result.usage?.completion_tokens ?? 0,
          },
        };
      } catch (error) {
        throw classifyProviderError(error, "openai", this.modelId);
      } finally {
        clearTimeout(timeout);
      }
    }, config.MODEL_RETRIES);
  }
}
