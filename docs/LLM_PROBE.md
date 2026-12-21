# LLM Probe — Gemini Interactions API

Date: 2026-12-21. Provider: `gemini` via `@google/genai` `client.interactions.create`
(endpoint `https://generativelanguage.googleapis.com/v1beta/.../interactions`,
`apiVersion: "v1beta"`). Model under test: `gemini-helium`.
Script: `server/scripts/llm-probe.ts` (`npm run llm:probe` in `server/`).
Key read from `GEMINI_API_KEY` via `server/src/config.ts` dotenv loading; never printed.

## Model verification

- `GET /v1beta/models` (via `server/scripts/list-models.ts`) lists `gemini-helium`.
- Official Gemini API docs use `gemini-helium` in Interactions API examples.
- Decision recorded in `DECISIONS.md`.

## Results (real output)

### P1 plain chat — PASS

```json
{ "ms": 17024, "stopReason": "end_turn", "usage": { "input": 50, "output": 2 }, "text": "ok" }
```

Note: `max_output_tokens: 50` still returned `end_turn` with 2 output tokens;
`gemini-helium` is a reasoning model — most of the token budget is consumed by
thought steps, so callers must size `maxTokens` generously (pipeline uses 4096+).

### P2a native tool call — PASS

```json
{ "ms": 5577, "stopReason": "tool_use", "tool": "get_time", "usage": { "input": 95, "output": 12 } }
```

### P2b tool result round trip — PASS (after fix)

First attempt failed with HTTP 400:
`Function call is missing a thought_signature in functionCall parts`.

Root cause: the Interactions API returns a `thought` step carrying a `signature`
immediately before each `function_call` step, and requires that signature echoed
back on the replayed `function_call`. Fix: `GeminiProvider` now captures the
thought-step signature into `Block.thought_signature` and re-emits it as
`signature` on the `function_call` step in `toSteps()`.

After fix:

```json
{ "ms": 11118, "stopReason": "end_turn",
  "text": "The current server time is **December 21, 2026, at 00:00:00 UTC** (`2026-12-21T00:00:00Z`).",
  "usage": { "input": 180, "output": 52 } }
```

Variants tested during diagnosis (all with the real key):
- `thought_signature` / `thoughtSignature` field on `function_call`: HTTP 400 unknown parameter.
- `signature` on `function_call`: accepted.
- Replaying the `thought` step before `function_call`: also accepted; the
  `signature` field approach is what the adapter uses.

### P3 JSON-only output — NOT TESTED (rate limited)

`429 Rate limit exceeded for model gemini-helium (limit: 20 requests per day on
Free Tier)`. The free-tier daily quota for `gemini-helium` was exhausted by P1–P2b
plus earlier probes in the same session.

### P4 json_action loop — NOT TESTED (rate limited)

Same 429. `LLM_TOOL_MODE` remains `native` (the default); `json_action` fallback
exists in the adapter layer but was not exercised live.

### P5 latency x3 — NOT TESTED (rate limited)

Observed single-call latency before quota exhaustion: ~5.5–17 s per call
(reasoning model). `LLM_MAX_CONCURRENCY` defaults to 1 for Gemini; 429s honour
`Retry-After` via `server/src/llm/retry.ts`.

### P6 raw interaction inspection — NOT TESTED (rate limited)

Partial evidence from the P2a response already inspected: `result.steps` contains
`thought` steps (with `signature`) followed by `function_call` /
`model_output` steps; `result.usage` exposes `total_input_tokens` /
`total_output_tokens`; `result.status` is `completed` / `incomplete` / `failed`.
The adapter strips `thought` steps from `Block[]` content and maps
`status === "failed"` to a classified `ProviderError`.

## Adapter handling summary

- Reasoning/thought parts: skipped (`step.type === "thought"`), signature kept
  only for tool-call replay.
- Safety/content blocks: surfaced via `result.status === "failed"` or step-level
  errors, classified by `classifyProviderError` (`CONTENT_BLOCKED` etc.).
- Usage metadata: `usage.total_input_tokens` / `total_output_tokens` recorded per call.
- Daily cap: `LLM_DAILY_CALL_CAP` (default 500) enforced in `acquireSlot`.
- Concurrency: `LLM_MAX_CONCURRENCY` (default 1) enforced via a FIFO queue.
