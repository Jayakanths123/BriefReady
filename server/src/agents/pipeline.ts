import type { Db } from "../db/connection.js";
import { createProviders } from "../llm/index.js";
import type { LLMProvider } from "../llm/provider.js";
import type { RootCause } from "../llm/errors.js";
import { hintForCode } from "../llm/errors.js";
import { insertAgentRun, finishAgentRun } from "../repos/runs.js";
import { getSources } from "../repos/sources.js";
import { runExtractor } from "./extractor.js";
import { runValidator } from "./validator.js";
import { detectInjection } from "../domain/injection.js";
import { runGapFinder } from "./gapFinder.js";
import { runRisk } from "./risk.js";
import { runClarification } from "./clarification.js";
import { runReply } from "./reply.js";
import type { AgentRuntimeResult } from "./runtime.js";

const NO_CREDENTIALS: RootCause = {
  code: "NO_CREDENTIALS",
  provider: "none",
  model: "none",
  hint: hintForCode("NO_CREDENTIALS"),
};

function engineFor(provider: LLMProvider): "ai" | "rules" {
  return provider.providerId === "rules" ? "rules" : "ai";
}

function runMeta(provider: LLMProvider, rootCause: RootCause | null) {
  return {
    engine: engineFor(provider),
    provider: provider.providerId ?? "unknown",
    model: provider.modelId ?? "unknown",
    rootCause,
  };
}

function failedCause(result: AgentRuntimeResult): RootCause | null {
  return result.state === "finished" ? null : (result.rootCause ?? null);
}

export async function runInitialPipeline(
  db: Db,
  requestId: string,
  runId: string,
  trigger: "initial" | "retry" = "initial",
  providers?: LLMProvider[],
): Promise<void> {
  await insertAgentRun(db, { id: runId, requestId, trigger });
  try {
    const sourcesResult = await getSources(db, requestId);
    const sources = sourcesResult.rows.map((source) => ({
      label: source.label,
      text: source.text,
    }));
    const chain = providers ?? createProviders();
    const aiConfigured = chain.some((provider) => provider.providerId !== "rules");
    let chosen: LLMProvider | null = null;
    let lastCause: RootCause | null = null;

    for (const provider of chain) {
      const extractor = await runExtractor({
        db,
        requestId,
        runId,
        provider,
        sources,
      });
      if (extractor.state === "finished") {
        chosen = provider;
        break;
      }
      lastCause = extractor.rootCause ?? lastCause;
    }

    if (!chosen) {
      await finishAgentRun(db, runId, "failed", lastCause?.code ?? "PROVIDER_ERROR", 0, 0, 0, {
        engine: "rules",
        provider: "none",
        model: "none",
        rootCause: lastCause ?? NO_CREDENTIALS,
      });
      return;
    }

    const provider = chosen;
    const results = [
      await runValidator({ db, requestId, runId, provider, sources }),
      await runGapFinder({ db, requestId, runId, provider, sources }),
      await runRisk({ db, requestId, runId, provider, sources }),
      await runClarification({ db, requestId, runId, provider, sources }),
    ];
    const failed = results.find((result) => result.state !== "finished");
    const failedRootCause = failed ? failedCause(failed) : null;
    const injectionSuspected = sources.some((source) => detectInjection(source.text));
    if (injectionSuspected) {
      await db.query(
        "insert into agent_steps(run_id,seq,agent,kind,result_status,error_code,duration_ms) values($1,$2,'orchestrator','handoff','ok','injection_suspected',0)",
        [runId, 1],
      );
    }
    if (failed) {
      await finishAgentRun(
        db,
        runId,
        "partial",
        failedRootCause?.code ?? "AGENT_STEP_LIMIT",
        0,
        0,
        0,
        runMeta(provider, failedRootCause ?? lastCause),
      );
      return;
    }
    await finishAgentRun(
      db,
      runId,
      "succeeded",
      null,
      0,
      0,
      0,
      runMeta(provider, engineFor(provider) === "rules" ? (lastCause ?? (aiConfigured ? null : NO_CREDENTIALS)) : null),
    );
  } catch {
    await finishAgentRun(db, runId, "failed", "INTERNAL", 0, 0, 0);
  }
}

export async function runReplyPipeline(
  db: Db,
  requestId: string,
  runId: string,
  trigger: "reply" | "retry" = "reply",
  providers?: LLMProvider[],
): Promise<void> {
  await insertAgentRun(db, { id: runId, requestId, trigger });
  try {
    const sourcesResult = await getSources(db, requestId);
    const sources = sourcesResult.rows.map((source) => ({
      label: source.label,
      text: source.text,
    }));
    const chain = providers ?? createProviders();
    const aiConfigured = chain.some((provider) => provider.providerId !== "rules");
    let chosen: LLMProvider | null = null;
    let lastCause: RootCause | null = null;

    for (const provider of chain) {
      const reply = await runReply({
        db,
        requestId,
        runId,
        provider,
        sources,
      });
      if (reply.state !== "finished") {
        lastCause = reply.rootCause ?? lastCause;
        continue;
      }
      const clarification = await runClarification({
        db,
        requestId,
        runId,
        provider,
        sources,
      });
      chosen = provider;
      if (clarification.state !== "finished") {
        await finishAgentRun(
          db,
          runId,
          "partial",
          clarification.rootCause?.code ?? "AGENT_STEP_LIMIT",
          0,
          0,
          0,
          runMeta(provider, clarification.rootCause ?? lastCause),
        );
        return;
      }
      break;
    }

    if (!chosen) {
      await finishAgentRun(db, runId, "failed", lastCause?.code ?? "PROVIDER_ERROR", 0, 0, 0, {
        engine: "rules",
        provider: "none",
        model: "none",
        rootCause: lastCause ?? NO_CREDENTIALS,
      });
      return;
    }

    await finishAgentRun(
      db,
      runId,
      "succeeded",
      null,
      0,
      0,
      0,
      runMeta(chosen, engineFor(chosen) === "rules" ? (lastCause ?? (aiConfigured ? null : NO_CREDENTIALS)) : null),
    );
  } catch {
    await finishAgentRun(db, runId, "failed", "INTERNAL", 0, 0, 0);
  }
}
