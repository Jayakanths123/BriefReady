import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { GoogleGenAI } from "@google/genai";
import { config } from "../config.js";
import { AnthropicProvider } from "./anthropic.js";
import { OpenAIProvider } from "./openai.js";
import { GeminiProvider } from "./gemini.js";
import { MockProvider } from "./mock.js";
import { RulesProvider } from "./rules.js";
import type { LLMProvider } from "./provider.js";

function defaultModel(provider: string): string {
  if (config.LLM_MODEL) return config.LLM_MODEL;
  if (provider === "anthropic") return "claude-sonnet-5-5";
  if (provider === "openai") return "gpt-4.1-mini";
  return "gemini-3.1-flash-lite";
}

function buildProvider(name: "anthropic" | "openai" | "gemini"): LLMProvider | null {
  if (name === "anthropic") {
    if (!config.ANTHROPIC_API_KEY) return null;
    return new AnthropicProvider(
      new Anthropic({ apiKey: config.ANTHROPIC_API_KEY }),
      defaultModel("anthropic"),
    );
  }
  if (name === "openai") {
    if (!config.OPENAI_API_KEY) return null;
    return new OpenAIProvider(
      new OpenAI({ apiKey: config.OPENAI_API_KEY }),
      defaultModel("openai"),
    );
  }
  if (!config.GEMINI_API_KEY) return null;
  return new GeminiProvider(
    new GoogleGenAI({ apiKey: config.GEMINI_API_KEY, apiVersion: "v1beta" }),
    defaultModel("gemini"),
  );
}

export function createProvider(): LLMProvider {
  return createProviders()[0] ?? new RulesProvider();
}

export function createProviders(): LLMProvider[] {
  if (config.LLM_PROVIDER === "mock") return [new MockProvider(), new RulesProvider()];
  if (config.LLM_PROVIDER === "rules") return [new RulesProvider()];

  const configured = config.LLM_PROVIDER as "anthropic" | "openai" | "gemini";
  const order: Array<"anthropic" | "openai" | "gemini"> = [
    configured,
    ...(["anthropic", "openai", "gemini"] as const).filter((name) => name !== configured),
  ];
  const providers: LLMProvider[] = [];
  for (const name of order) {
    const provider = buildProvider(name);
    if (provider) providers.push(provider);
  }
  providers.push(new RulesProvider());
  return providers;
}
