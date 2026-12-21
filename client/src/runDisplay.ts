export type RunDisplayInfo = {
  state: string;
  engine?: string;
  provider?: string | null;
  model?: string | null;
  errorCode?: string | null;
  rootCause?: { hint?: string } | null;
};

export function engineLabel(run: RunDisplayInfo): string {
  if (run.engine === "rules") return "rules mode (no AI)";
  const provider = run.provider ?? "unknown";
  const model = run.model ?? "unknown";
  return `AI: ${provider} · ${model}`;
}

export function runProblemMessage(run: RunDisplayInfo): string {
  if (run.rootCause?.hint) return run.rootCause.hint;
  switch (run.errorCode) {
    case "AGENT_STEP_LIMIT":
      return "The analysis used all its steps before finishing. Retry the run to continue.";
    case "RUN_MAX_TOOL_CALLS":
      return "The analysis hit its tool-call limit. Retry the run to continue.";
    case "RUN_MAX_TOKENS":
      return "The analysis hit its token limit. Retry the run to continue.";
    default:
      return "Analysis did not complete. Retry the run to continue.";
  }
}
