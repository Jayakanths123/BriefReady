import type { Db } from "../db/connection.js";

export async function insertAgentRun(
  db: Db,
  run: {
    id: string;
    requestId: string;
    trigger: "initial" | "reply" | "retry";
  },
) {
  await db.query(
    `insert into agent_runs(id,request_id,trigger,state)
     values($1,$2,$3,'running')`,
    [run.id, run.requestId, run.trigger],
  );
}

export async function finishAgentRun(
  db: Db,
  runId: string,
  state: "succeeded" | "partial" | "failed",
  errorCode: string | null,
  toolCalls: number,
  inputTokens: number,
  outputTokens: number,
  meta?: {
    engine?: "ai" | "rules";
    provider?: string;
    model?: string;
    rootCause?: unknown;
  },
) {
  await db.query(
    `update agent_runs
     set state=$2,ended_at=now(),error_code=$3,tool_calls=$4,input_tokens=$5,output_tokens=$6,
         engine=$7,provider=$8,model=$9,root_cause=$10::jsonb
     where id=$1`,
    [
      runId,
      state,
      errorCode,
      toolCalls,
      inputTokens,
      outputTokens,
      meta?.engine ?? "ai",
      meta?.provider ?? null,
      meta?.model ?? null,
      meta?.rootCause ? JSON.stringify(meta.rootCause) : null,
    ],
  );
}
