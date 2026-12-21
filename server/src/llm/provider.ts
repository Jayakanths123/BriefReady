export type Block =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: unknown; thought_signature?: string }
  | { type: "tool_result"; tool_use_id: string; content: string; is_error?: boolean };

export type Msg = { role: "user" | "assistant"; content: Block[] };

export type ToolDef = {
  name: string;
  description: string;
  input_schema: object;
};

export interface LLMProvider {
  readonly providerId?: string;
  readonly modelId?: string;
  chat(req: {
    system: string;
    messages: Msg[];
    tools: ToolDef[];
    maxTokens: number;
    timeoutMs: number;
  }): Promise<{
    content: Block[];
    stopReason: "tool_use" | "end_turn" | "max_tokens";
    usage: { input: number; output: number };
  }>;
}
