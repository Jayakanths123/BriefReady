import { GoogleGenAI } from "@google/genai";
import { config } from "../src/config.js";
import { GeminiProvider } from "../src/llm/gemini.js";
import type { Msg, ToolDef } from "../src/llm/provider.js";

const MODEL = process.env.LLM_MODEL || "gemini-helium";

function log(step: string, data: unknown) {
  console.log(`\n=== ${step} ===`);
  console.log(typeof data === "string" ? data : JSON.stringify(data, null, 2));
}

async function timed<T>(fn: () => Promise<T>): Promise<{ value: T; ms: number }> {
  const started = Date.now();
  const value = await fn();
  return { value, ms: Date.now() - started };
}

const getTimeTool: ToolDef = {
  name: "get_time",
  description: "Returns the current server time as an ISO string.",
  input_schema: { type: "object", properties: {} },
};

async function main() {
  if (!config.GEMINI_API_KEY) {
    log("probe", "GEMINI_API_KEY not set — all live probes NOT TESTED");
    return;
  }
  const client = new GoogleGenAI({ apiKey: config.GEMINI_API_KEY, apiVersion: "v1beta" });
  const provider = new GeminiProvider(client, MODEL);

  // P1: plain chat through the real adapter
  try {
    const { value, ms } = await timed(() => provider.chat({
      system: "You are a terse assistant.",
      messages: [{ role: "user", content: [{ type: "text", text: "Reply with exactly: ok" }] }],
      tools: [],
      maxTokens: 50,
      timeoutMs: 90000,
    }));
    log("P1 plain chat", {
      ms,
      stopReason: value.stopReason,
      usage: value.usage,
      text: value.content.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join(""),
    });
  } catch (error) {
    log("P1 plain chat", `FAILED: ${error instanceof Error ? error.message : error}`);
  }

  // P2: native tool-call round trip
  try {
    const first = await timed(() => provider.chat({
      system: "Use the get_time tool when asked for the time.",
      messages: [{ role: "user", content: [{ type: "text", text: "What time is it? Use the tool." }] }],
      tools: [getTimeTool],
      maxTokens: 200,
      timeoutMs: 90000,
    }));
    const toolUse = first.value.content.find((b) => b.type === "tool_use");
    log("P2a tool call", {
      ms: first.ms,
      stopReason: first.value.stopReason,
      tool: toolUse?.type === "tool_use" ? toolUse.name : null,
      usage: first.value.usage,
    });
    if (toolUse?.type === "tool_use") {
      const messages: Msg[] = [
        { role: "user", content: [{ type: "text", text: "What time is it? Use the tool." }] },
        { role: "assistant", content: first.value.content },
        { role: "user", content: [{ type: "tool_result", tool_use_id: toolUse.id, content: "2026-12-21T00:00:00Z" }] },
      ];
      const second = await timed(() => provider.chat({
        system: "Use the get_time tool when asked for the time.",
        messages,
        tools: [getTimeTool],
        maxTokens: 200,
        timeoutMs: 90000,
      }));
      log("P2b tool result round trip", {
        ms: second.ms,
        stopReason: second.value.stopReason,
        text: second.value.content.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join(""),
        usage: second.value.usage,
      });
    }
  } catch (error) {
    log("P2 tool round trip", `FAILED: ${error instanceof Error ? error.message : error}`);
  }

  // P3: JSON-only output
  try {
    const { value, ms } = await timed(() => provider.chat({
      system: 'Respond only with a JSON object {"ok":true} and nothing else.',
      messages: [{ role: "user", content: [{ type: "text", text: "Give me the JSON." }] }],
      tools: [],
      maxTokens: 100,
      timeoutMs: 90000,
    }));
    const text = value.content.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join("");
    let parsed: unknown = null;
    try { parsed = JSON.parse(text.trim()); } catch { parsed = "NOT_JSON"; }
    log("P3 JSON-only", { ms, parsed, usage: value.usage });
  } catch (error) {
    log("P3 JSON-only", `FAILED: ${error instanceof Error ? error.message : error}`);
  }

  // P4: 3-step json_action loop (fallback mode viability)
  try {
    const toolSpec = JSON.stringify({
      tools: [{ name: "get_time", description: "Returns current time", parameters: { type: "object", properties: {} } }],
      protocol: 'Reply with exactly one JSON object: {"tool":"<name>","args":{}} or {"finish":"<summary>"}.',
    });
    const messages: Msg[] = [
      { role: "user", content: [{ type: "text", text: `${toolSpec}\n\nWhat time is it?` }] },
    ];
    const steps: unknown[] = [];
    for (let index = 0; index < 3; index += 1) {
      const { value, ms } = await timed(() => provider.chat({
        system: "You emit JSON tool calls only.",
        messages,
        tools: [],
        maxTokens: 200,
        timeoutMs: 90000,
      }));
      const text = value.content.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join("");
      steps.push({ ms, text });
      let action: { tool?: string; args?: unknown; finish?: string } | null = null;
      try { action = JSON.parse(text.trim()); } catch { action = null; }
      if (!action) break;
      if (action.finish) break;
      if (action.tool === "get_time") {
        messages.push({ role: "assistant", content: [{ type: "text", text }] });
        messages.push({ role: "user", content: [{ type: "text", text: "tool_result: 2026-12-21T00:00:00Z" }] });
        continue;
      }
      break;
    }
    log("P4 json_action loop", steps);
  } catch (error) {
    log("P4 json_action loop", `FAILED: ${error instanceof Error ? error.message : error}`);
  }

  // P5: latency over 3 plain calls
  try {
    const timings: number[] = [];
    for (let index = 0; index < 3; index += 1) {
      const { ms } = await timed(() => provider.chat({
        system: "Reply with one word.",
        messages: [{ role: "user", content: [{ type: "text", text: "Say ok" }] }],
        tools: [],
        maxTokens: 20,
        timeoutMs: 90000,
      }));
      timings.push(ms);
    }
    log("P5 latency x3", { timings, mean: Math.round(timings.reduce((a, b) => a + b, 0) / timings.length) });
  } catch (error) {
    log("P5 latency", `FAILED: ${error instanceof Error ? error.message : error}`);
  }

  // P6: raw interaction inspection — thought steps, safety, usage metadata
  try {
    const raw = await client.interactions.create({
      model: MODEL,
      input: "Say ok",
      generation_config: { max_output_tokens: 50 },
    });
    log("P6 raw interaction", {
      status: raw.status,
      stepTypes: raw.steps.map((step) => step.type),
      usage: raw.usage,
      hasThoughtStep: raw.steps.some((step) => step.type === "thought"),
      outputText: raw.output_text,
    });
  } catch (error) {
    log("P6 raw interaction", `FAILED: ${error instanceof Error ? error.message : error}`);
  }
}

main().catch((error) => {
  console.log("PROBE_FATAL", error instanceof Error ? error.message : error);
  process.exit(1);
});
