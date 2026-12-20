import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { config } from "../config.js";
import { AnthropicProvider } from "./anthropic.js";
import { OpenAIProvider } from "./openai.js";
import { MockProvider } from "./mock.js";
import type { LLMProvider } from "./provider.js";

export function createProvider(): LLMProvider {
  if (config.LLM_PROVIDER === "anthropic") {
    return new AnthropicProvider(
      new Anthropic({ apiKey: config.ANTHROPIC_API_KEY }),
      config.LLM_MODEL || "claude-sonnet-5-5",
    );
  }
  if (config.LLM_PROVIDER === "openai") {
    return new OpenAIProvider(
      new OpenAI({ apiKey: config.OPENAI_API_KEY }),
      config.LLM_MODEL || "gpt-4.1-mini",
    );
  }
  return new MockProvider();
}
