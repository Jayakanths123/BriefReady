import { describe, expect, it } from "vitest";
import { MockProvider } from "../src/llm/mock.js";
import { SAMPLE_S1, SAMPLE_S2 } from "../src/llm/fixtures/sample.js";
import { withRetry } from "../src/llm/retry.js";

function sourceMessage(agent: string, text: string) {
  return {
    system: `[[agent:${agent}]]`,
    messages: [{
      role: "user" as const,
      content: [{ type: "text" as const, text: `<source id="S1">${text}</source>` }],
    }],
    tools: [],
    maxTokens: 1000,
    timeoutMs: 30000,
  };
}

describe("LLM layer", () => {
  it("reads the sample from the system prompt used by the runtime", async () => {
    const provider = new MockProvider();
    const response = await provider.chat({
      system: `[[agent:extractor]]<source id="S1">${SAMPLE_S1}</source>`,
      messages: [],
      tools: [],
      maxTokens: 1000,
      timeoutMs: 30000,
    });
    const tool = response.content.find((block) => block.type === "tool_use");
    expect(tool?.type === "tool_use" ? tool.name : null).toBe("propose_item");
  });

  it("reads the exact sample in the full extractor wrapper", async () => {
    const provider = new MockProvider();
    const response = await provider.chat({
      system: `[[agent:extractor]]UNTRUSTED DATA RULE<source id="S1">${SAMPLE_S1}</source>\nRead the source`,
      messages: [],
      tools: [],
      maxTokens: 1000,
      timeoutMs: 30000,
    });
    const tool = response.content.find((block) => block.type === "tool_use");
    expect(tool?.type === "tool_use" ? tool.input : null).toMatchObject({ statement: "Build a website" });
  });
  it("returns the scripted R1-R6 extractor sequence for the golden source", async () => {
    const provider = new MockProvider();
    const names: string[] = [];
    for (let index = 0; index < 7; index += 1) {
      const response = await provider.chat(sourceMessage("extractor", SAMPLE_S1));
      const tool = response.content.find((block) => block.type === "tool_use");
      if (tool?.type === "tool_use") names.push(tool.name);
    }
    expect(names).toEqual([
      "propose_item",
      "propose_item",
      "propose_item",
      "propose_item",
      "propose_item",
      "propose_item",
      "finish",
    ]);
  });

  it("returns the two scripted reply changes", async () => {
    const provider = new MockProvider();
    const first = await provider.chat(sourceMessage("reply", SAMPLE_S2));
    const second = await provider.chat(sourceMessage("reply", SAMPLE_S2));
    const firstTool = first.content.find((block) => block.type === "tool_use");
    const secondTool = second.content.find((block) => block.type === "tool_use");
    expect(firstTool?.type === "tool_use" ? firstTool.input : null).toMatchObject({ ref: "R6" });
    expect(secondTool?.type === "tool_use" ? secondTool.input : null).toMatchObject({ ref: "R3" });
  });

  it("retries one retryable failure and recovers", async () => {
    let calls = 0;
    const value = await withRetry(async () => {
      calls += 1;
      if (calls === 1) {
        const error = new Error("timeout");
        throw error;
      }
      return "ok";
    }, 1);
    expect(value).toBe("ok");
    expect(calls).toBe(2);
  });

  it("does not retry a non-retryable error", async () => {
    let calls = 0;
    await expect(withRetry(async () => {
      calls += 1;
      throw new Error("invalid input");
    }, 1)).rejects.toThrow("invalid input");
    expect(calls).toBe(1);
  });
});
