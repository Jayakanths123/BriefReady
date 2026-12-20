import { z } from "zod";
import type { RegisteredTool } from "./runtime.js";

export function finishTool(handler: (args: { summary: string }, ctx: never) => Promise<unknown>): RegisteredTool {
  return {
    def: {
      name: "finish",
      description: "Finish the agent run",
      input_schema: { type: "object", properties: { summary: { type: "string" } }, required: ["summary"] },
    },
    schema: z.object({ summary: z.string().min(1).max(1000) }),
    handler: handler as never,
  };
}
