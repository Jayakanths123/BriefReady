import type { Db } from "../db/connection.js";
import { createProvider } from "../llm/index.js";
import { insertAgentRun, finishAgentRun } from "../repos/runs.js";
import { getSources } from "../repos/sources.js";
import { runExtractor } from "./extractor.js";
import { runValidator } from "./validator.js";
import { detectInjection } from "../domain/injection.js";
import { runGapFinder } from "./gapFinder.js";
import { runRisk } from "./risk.js";
import { runClarification } from "./clarification.js";
import { runReply } from "./reply.js";

export async function runInitialPipeline(
  db: Db,
  requestId: string,
  runId: string,
  trigger: "initial" | "retry" = "initial",
): Promise<void> {
  await insertAgentRun(db, { id: runId, requestId, trigger });
  try {
    const sourcesResult = await getSources(db, requestId);
    const sources = sourcesResult.rows.map((source) => ({
      label: source.label,
      text: source.text,
    }));
    const provider = createProvider();
    const extractor = await runExtractor({
      db,
      requestId,
      runId,
      provider,
      sources,
    });
    if (extractor.state === "error" || extractor.state === "step_limit") {
      await finishAgentRun(db, runId, "partial", "AGENT_STEP_LIMIT", 0, 0, 0);
      return;
    }
    await runValidator({
      db,
      requestId,
      runId,
      provider,
      sources,
    });
    await runGapFinder({ db, requestId, runId, provider, sources });
    await runRisk({ db, requestId, runId, provider, sources });
    await runClarification({ db, requestId, runId, provider, sources });
    const injectionSuspected = sources.some((source) => detectInjection(source.text));
    if (injectionSuspected) {
      await db.query(
        "insert into agent_steps(run_id,seq,agent,kind,result_status,error_code,duration_ms) values($1,$2,'orchestrator','handoff','ok','injection_suspected',0)",
        [runId, 1],
      );
    }
    await finishAgentRun(db, runId, "succeeded", null, 0, 0, 0);
  } catch {
    await finishAgentRun(db, runId, "failed", "INTERNAL", 0, 0, 0);
  }
}

export async function runReplyPipeline(
  db: Db,
  requestId: string,
  runId: string,
  trigger: "reply" | "retry" = "reply",
): Promise<void> {
  await insertAgentRun(db, { id: runId, requestId, trigger });
  try {
    const sourcesResult = await getSources(db, requestId);
    const sources = sourcesResult.rows.map((source) => ({
      label: source.label,
      text: source.text,
    }));
    await runReply({
      db,
      requestId,
      runId,
      provider: createProvider(),
      sources,
    });
    await runClarification({
      db,
      requestId,
      runId,
      provider: createProvider(),
      sources,
    });
    await finishAgentRun(db, runId, "succeeded", null, 0, 0, 0);
  } catch {
    await finishAgentRun(db, runId, "failed", "INTERNAL", 0, 0, 0);
  }
}
