import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

type JsonRecord = Record<string, unknown>;

const apiBaseUrl = (process.env.API_BASE_URL ?? "http://localhost:4000").replace(/\/+$/, "");
const here = path.dirname(fileURLToPath(import.meta.url));

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  const body = await response.text();
  let parsed: unknown;
  try {
    parsed = body ? JSON.parse(body) as unknown : {};
  } catch {
    throw new Error(`Backend returned invalid JSON (${response.status})`);
  }
  if (!response.ok) {
    const message = typeof parsed === "object" && parsed !== null && "error" in parsed
      ? String((parsed as { error?: { message?: unknown } }).error?.message ?? "Backend request failed")
      : "Backend request failed";
    throw new Error(`${response.status}: ${message}`);
  }
  return parsed as T;
}

const health = await getJson<{ ok: boolean; provider: string; model: string }>(
  `${apiBaseUrl}/api/health`,
);
const requestList = await getJson<{
  requests: Array<{ id: string; title: string; currentVersion: number }>;
}>(`${apiBaseUrl}/api/requests`);

let itemCount = 0;
let quoteCount = 0;
let validQuoteCount = 0;
let missingCount = 0;
let validMissingCount = 0;
let runCount = 0;
let stepCount = 0;
let toolCallCount = 0;
let tokenCount = 0;
let fallbackCount = 0;
const failures: string[] = [];
const requests: Array<JsonRecord> = [];

for (const listedRequest of requestList.requests) {
  const snapshot = await getJson<{
    request: { id: string; title: string; currentVersion: number };
    sources: Array<{ label: string; text: string }>;
    items: Array<{
      ref: string;
      status: string;
      sourceLabel: string | null;
      quote: string | null;
      startOffset: number | null;
      endOffset: number | null;
      rationale: string;
    }>;
    activeRun: null | { id: string; state: string };
  }>(`${apiBaseUrl}/api/requests/${encodeURIComponent(listedRequest.id)}`);

  const sourceByLabel = new Map(snapshot.sources.map((source) => [source.label, source.text]));
  const requestMetrics = {
    id: snapshot.request.id,
    currentVersion: snapshot.request.currentVersion,
    itemCount: snapshot.items.length,
    quoteCount: 0,
    validQuoteCount: 0,
    missingCount: 0,
    validMissingCount: 0,
    runState: snapshot.activeRun?.state ?? null,
    fallbackUsed: false,
    stepCount: 0,
    toolCallCount: 0,
    tokenCount: 0,
  };

  for (const item of snapshot.items) {
    itemCount += 1;
    if (item.status === "Missing") {
      missingCount += 1;
      requestMetrics.missingCount += 1;
      if (!item.quote && item.sourceLabel === null && item.rationale.trim().length >= 15) {
        validMissingCount += 1;
        requestMetrics.validMissingCount += 1;
      } else {
        failures.push(`${snapshot.request.id}/${item.ref}: invalid Missing-item evidence`);
      }
      continue;
    }

    quoteCount += 1;
    requestMetrics.quoteCount += 1;
    const source = item.sourceLabel ? sourceByLabel.get(item.sourceLabel) : undefined;
    const valid = source !== undefined
      && item.quote !== null
      && item.startOffset !== null
      && item.endOffset !== null
      && source.slice(item.startOffset, item.endOffset) === item.quote;
    if (valid) {
      validQuoteCount += 1;
      requestMetrics.validQuoteCount += 1;
    } else {
      failures.push(`${snapshot.request.id}/${item.ref}: quote offsets do not match persisted source`);
    }
  }

  if (snapshot.activeRun) {
    const run = await getJson<{
      id: string;
      state: string;
      fallbackUsed: boolean;
      toolCalls: number;
      tokens: number;
      steps: Array<{ kind: string; inputTokens: number; outputTokens: number }>;
    }>(`${apiBaseUrl}/api/runs/${encodeURIComponent(snapshot.activeRun.id)}`);
    runCount += 1;
    const runTools = run.steps.filter((step) => step.kind === "tool_call").length;
    const runTokens = run.steps.reduce(
      (total, step) => total + step.inputTokens + step.outputTokens,
      0,
    );
    stepCount += run.steps.length;
    toolCallCount += runTools;
    tokenCount += runTokens;
    fallbackCount += Number(run.fallbackUsed);
    requestMetrics.runState = run.state;
    requestMetrics.fallbackUsed = run.fallbackUsed;
    requestMetrics.stepCount = run.steps.length;
    requestMetrics.toolCallCount = runTools;
    requestMetrics.tokenCount = runTokens;
  }
  requests.push(requestMetrics);
}

const report = {
  source: "live backend API",
  apiBaseUrl,
  provider: health.provider,
  model: health.model,
  generatedAt: new Date().toISOString(),
  requestCount: requests.length,
  itemCount,
  quoteValidityRate: quoteCount === 0 ? null : validQuoteCount / quoteCount,
  missingInvariantRate: missingCount === 0 ? null : validMissingCount / missingCount,
  averageStepsPerRun: runCount === 0 ? null : stepCount / runCount,
  averageToolCallsPerRun: runCount === 0 ? null : toolCallCount / runCount,
  averageTokensPerRun: runCount === 0 ? null : tokenCount / runCount,
  fallbackRate: runCount === 0 ? null : fallbackCount / runCount,
  failures,
  requests,
};

const outputPath = path.resolve(here, "../../eval/results.json");
await fs.mkdir(path.dirname(outputPath), { recursive: true });
await fs.writeFile(outputPath, JSON.stringify(report, null, 2), "utf8");
console.log(JSON.stringify(report, null, 2));
if (failures.length > 0) process.exitCode = 1;
