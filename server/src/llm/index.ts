import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { GoogleGenAI } from "@google/genai";
import { config } from "../config.js";
import { AnthropicProvider } from "./anthropic.js";
import { OpenAIProvider } from "./openai.js";
import { GeminiProvider } from "./gemini.js";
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
  if (config.LLM_PROVIDER === "gemini") {
    return new GeminiProvider(
      new GoogleGenAI({ apiKey: config.GEMINI_API_KEY, apiVersion: "v1beta" }),
      config.LLM_MODEL || "gemini-helium",
    );
  }
  return new MockProvider();
}
