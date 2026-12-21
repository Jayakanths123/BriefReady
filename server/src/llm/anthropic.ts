import Anthropic from "@anthropic-ai/sdk";
import type { Block, LLMProvider, ToolDef } from "./provider.js";
import { withRetry } from "./retry.js";
import { classifyProviderError } from "./errors.js";
import { config } from "../config.js";

export class AnthropicProvider implements LLMProvider {
  readonly providerId = "anthropic";
  readonly modelId: string;

  constructor(
    private readonly client: Anthropic,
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
        const result = await this.client.messages.create({
          model: this.modelId,
          system: req.system,
          messages: req.messages as Anthropic.MessageParam[],
          tools: req.tools as Anthropic.Tool[],
          max_tokens: req.maxTokens,
        }, { signal: controller.signal });
        const content: Block[] = result.content.map((block) => {
          if (block.type === "tool_use") {
            return { type: "tool_use", id: block.id, name: block.name, input: block.input };
          }
          if (block.type === "text") {
            return { type: "text", text: block.text };
          }
          return { type: "text", text: "" };
        });
        return {
          content,
          stopReason: result.stop_reason === "tool_use"
            ? "tool_use" as const
            : result.stop_reason === "max_tokens"
              ? "max_tokens" as const
              : "end_turn" as const,
          usage: { input: result.usage.input_tokens, output: result.usage.output_tokens },
        };
      } catch (error) {
        throw classifyProviderError(error, "anthropic", this.modelId);
      } finally {
        clearTimeout(timeout);
      }
    }, config.MODEL_RETRIES);
  }
}
