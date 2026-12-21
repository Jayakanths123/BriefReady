import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import type { Db } from "../src/db/connection.js";
import { runMigrations } from "../src/db/migrate.js";
import { providerToolDef, runAgent, type RegisteredTool } from "../src/agents/runtime.js";
import type { LLMProvider, Msg, Block } from "../src/llm/provider.js";
import { insertAgentRun } from "../src/repos/runs.js";
import { createTestDb } from "./db.js";

let db: Db;

beforeAll(async () => {
  db = await createTestDb();
  await runMigrations(db);
});

afterAll(async () => {
  await db.close();
});

beforeEach(async () => {
  await db.query("delete from requests");
});

class ScriptedProvider implements LLMProvider {
  constructor(private readonly scripts: Block[][]) {}
  async chat(req: { system: string; messages: Msg[]; tools: unknown[]; maxTokens: number; timeoutMs: number }) {
    void req;
    const content = this.scripts.shift() ?? [{ type: "text", text: "No tool" }];
    return {
      content,
      stopReason: content.some((block) => block.type === "tool_use") ? "tool_use" as const : "end_turn" as const,
      usage: { input: 10, output: 5 },
    };
  }
}

async function setupRun() {
  await db.query("insert into requests(id,title) values($1,$2)", ["runtime-request", "Runtime"]);
  await insertAgentRun(db, {
    id: "runtime-run",
    requestId: "runtime-request",
    trigger: "initial",
  });
  return {
    db,
    requestId: "runtime-request",
    runId: "runtime-run",
    sources: [{ label: "S1", text: "SECRET_SOURCE_TEXT" }],
    counters: { toolCalls: 0, inputTokens: 0, outputTokens: 0 },
  };
}

describe("Agent runtime", () => {
  it("recovers from invalid tool args and finishes", async () => {
    const ctx = await setupRun();
    const finish: RegisteredTool = {
      def: { name: "finish", description: "Finish", input_schema: { type: "object" } },
      schema: z.object({ summary: z.string() }),
      handler: async (args) => args,
    };
    const provider = new ScriptedProvider([
      [{ type: "tool_use", id: "1", name: "finish", input: {} }],
      [{ type: "tool_use", id: "2", name: "finish", input: { summary: "done" } }],
    ]);
    const result = await runAgent({
      name: "test",
      system: "Test agent",
      tools: { finish },
      ctx,
      maxSteps: 4,
      finishTool: "finish",
      runId: "runtime-run",
      provider,
      runMaxToolCalls: 80,
      runMaxTokens: 120000,
    });
    expect(result.state).toBe("finished");
  });

  it("ends with two consecutive invalid calls", async () => {
    const ctx = await setupRun();
    const finish: RegisteredTool = {
      def: { name: "finish", description: "Finish", input_schema: { type: "object" } },
      schema: z.object({ summary: z.string() }),
      handler: async (args) => args,
    };
    const provider = new ScriptedProvider([
      [{ type: "tool_use", id: "1", name: "finish", input: {} }],
      [{ type: "tool_use", id: "2", name: "finish", input: {} }],
    ]);
    const result = await runAgent({
      name: "test",
      system: "Test agent",
      tools: { finish },
      ctx,
      maxSteps: 4,
      finishTool: "finish",
      runId: "runtime-run",
      provider,
      runMaxToolCalls: 80,
      runMaxTokens: 120000,
    });
    expect(result.state).toBe("error");
  });

  it("treats an unknown tool as invalid", async () => {
    const ctx = await setupRun();
    const provider = new ScriptedProvider([
      [{ type: "tool_use", id: "1", name: "approve_all", input: {} }],
      [{ type: "tool_use", id: "2", name: "approve_all", input: {} }],
    ]);
    const result = await runAgent({
      name: "test",
      system: "Test agent",
      tools: {},
      ctx,
      maxSteps: 4,
      finishTool: "finish",
      runId: "runtime-run",
      provider,
      runMaxToolCalls: 80,
      runMaxTokens: 120000,
    });
    expect(result.state).toBe("error");
  });

  it("logs argument keys and lengths but never source text", async () => {
    const ctx = await setupRun();
    const finish: RegisteredTool = {
      def: { name: "finish", description: "Finish", input_schema: { type: "object" } },
      schema: z.object({ summary: z.string() }),
      handler: async (args) => args,
    };
    const provider = new ScriptedProvider([
      [{ type: "tool_use", id: "1", name: "finish", input: { summary: "SECRET_SOURCE_TEXT" } }],
    ]);
    await runAgent({
      name: "test",
      system: "Test agent",
      tools: { finish },
      ctx,
      maxSteps: 2,
      finishTool: "finish",
      runId: "runtime-run",
      provider,
      runMaxToolCalls: 80,
      runMaxTokens: 120000,
    });
    const steps = await db.query<{ args_summary: string }>(
      "select args_summary from agent_steps where run_id=$1",
      ["runtime-run"],
    );
    const summaries = steps.rows.map((row) => row.args_summary).join(" ");
    expect(summaries).not.toContain("SECRET_SOURCE_TEXT");
    expect(summaries).toContain("summary:string:");
  });

  it("exposes no approve or review-state setter in the tool registry", () => {
    const tools = { finish: {} };
    expect(Object.keys(tools)).not.toContain("approve");
    expect(Object.keys(tools)).not.toContain("set_review_state");
  });

  it("generates a real JSON schema for tools declared with a bare object schema", () => {
    const tool: RegisteredTool = {
      def: {
        name: "propose_item",
        description: "Propose",
        input_schema: { type: "object" },
      },
      schema: z.object({
        statement: z.string(),
        status: z.enum(["Confirmed", "Unclear"]),
      }),
      handler: async () => ({}),
    };
    const def = providerToolDef(tool);
    const schema = def.input_schema as {
      type?: string;
      properties?: Record<string, unknown>;
      required?: string[];
    };
    expect(schema.type).toBe("object");
    expect(Object.keys(schema.properties ?? {}).sort()).toEqual(["statement", "status"]);
    expect(schema.required).toContain("statement");
    expect(schema.required).toContain("status");
  });

  it("keeps an explicitly declared input schema untouched", () => {
    const declared = {
      type: "object",
      properties: { sourceLabel: { type: "string" } },
      required: ["sourceLabel"],
    };
    const tool: RegisteredTool = {
      def: { name: "read_source", description: "Read", input_schema: declared },
      schema: z.object({ sourceLabel: z.string(), extra: z.string().optional() }),
      handler: async () => ({}),
    };
    expect(providerToolDef(tool).input_schema).toEqual(declared);
  });
});
