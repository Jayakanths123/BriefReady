export type ProviderErrorCode =
  | "AUTH"
  | "MODEL_NOT_FOUND"
  | "BAD_REQUEST"
  | "RATE_LIMITED"
  | "TIMEOUT"
  | "PROVIDER_5XX"
  | "SCHEMA_INVALID"
  | "TOOL_MALFORMED"
  | "CONTENT_BLOCKED"
  | "NO_CREDENTIALS"
  | "UNKNOWN";

export type RootCause = {
  code: ProviderErrorCode | string;
  httpStatus?: number;
  provider: string;
  model: string;
  hint: string;
};

export const RETRYABLE_CODES = new Set(["RATE_LIMITED", "TIMEOUT", "PROVIDER_5XX", "UNKNOWN"]);

const HINTS: Record<string, string> = {
  AUTH: "The AI provider rejected the API key. Check the provider key on the server (for example GEMINI_API_KEY).",
  MODEL_NOT_FOUND: "The configured model does not exist at the provider. Set LLM_MODEL to a model id from the provider's model list.",
  BAD_REQUEST: "The provider rejected the request, for example unsupported tools or an invalid schema. Check LLM_TOOL_MODE and the tool definitions.",
  RATE_LIMITED: "The provider rate limit was reached. Wait a moment and retry the analysis.",
  TIMEOUT: "The provider did not respond in time. Retry the analysis.",
  PROVIDER_5XX: "The provider returned a server error. Retry later or switch to another provider.",
  SCHEMA_INVALID: "The model output did not match the expected schema. Retry the analysis.",
  TOOL_MALFORMED: "The model returned a malformed tool call. Retry the analysis.",
  CONTENT_BLOCKED: "The provider blocked the content for safety reasons. Rephrase the request or continue in rules mode.",
  NO_CREDENTIALS: "No AI provider key is configured on the server. Set a provider key, or continue in rules mode.",
  UNKNOWN: "The provider call failed for an unknown reason. Retry the analysis.",
};

export function hintForCode(code: string): string {
  return HINTS[code] ?? HINTS.UNKNOWN;
}

export class ProviderError extends Error {
  readonly rootCause: RootCause;
  readonly retryAfterMs?: number;

  constructor(rootCause: RootCause, options?: { retryAfterMs?: number }) {
    super(`Provider failure ${rootCause.code} (${rootCause.provider}/${rootCause.model})`);
    this.name = "ProviderError";
    this.rootCause = rootCause;
    this.retryAfterMs = options?.retryAfterMs;
  }
}

function statusToCode(status: number): ProviderErrorCode {
  if (status === 401 || status === 403) return "AUTH";
  if (status === 404) return "MODEL_NOT_FOUND";
  if (status === 400 || status === 422) return "BAD_REQUEST";
  if (status === 408) return "TIMEOUT";
  if (status === 429) return "RATE_LIMITED";
  if (status >= 500) return "PROVIDER_5XX";
  return "BAD_REQUEST";
}

function parseRetryAfter(value: string | null): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  if (Number.isFinite(date)) return Math.max(0, date - Date.now());
  return undefined;
}

export function providerErrorFromResponse(
  response: Response,
  provider: string,
  model: string,
): ProviderError {
  const status = response.status;
  const code = statusToCode(status);
  return new ProviderError(
    {
      code,
      httpStatus: status,
      provider,
      model,
      hint: hintForCode(code),
    },
    { retryAfterMs: code === "RATE_LIMITED" ? parseRetryAfter(response.headers.get("retry-after")) : undefined },
  );
}

function errorStatus(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const candidates = [
    (error as { status?: unknown }).status,
    (error as { statusCode?: unknown }).statusCode,
    (error as { response?: { status?: unknown } }).response?.status,
    (error as { code?: unknown }).code,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === "number" && candidate >= 100 && candidate < 600) return candidate;
  }
  return undefined;
}

export function classifyProviderError(
  error: unknown,
  provider: string,
  model: string,
): ProviderError {
  if (error instanceof ProviderError) return error;

  const status = errorStatus(error);
  if (status !== undefined) {
    const code = statusToCode(status);
    return new ProviderError(
      { code, httpStatus: status, provider, model, hint: hintForCode(code) },
    );
  }

  const name = error instanceof Error ? error.name : "";
  const message = error instanceof Error ? error.message : String(error ?? "");

  let code: ProviderErrorCode = "UNKNOWN";
  if (name === "ZodError" || /schema|validation/i.test(message) && /zod|schema/i.test(name + message)) {
    code = "SCHEMA_INVALID";
  } else if (error instanceof SyntaxError || /malformed|invalid json|unexpected token/i.test(message)) {
    code = "TOOL_MALFORMED";
  } else if (/safety|blocked|content.?filter|prohibited|recitation/i.test(message)) {
    code = "CONTENT_BLOCKED";
  } else if (/timeout|timed out|aborted|abort|ETIMEDOUT|ECONNABORTED|fetch failed|ECONNRESET|ENOTFOUND|EAI_AGAIN|network/i.test(message)) {
    code = "TIMEOUT";
  } else if (/unauthorized|forbidden|api.?key|invalid key|authentication|permission/i.test(message)) {
    code = "AUTH";
  } else if (/not found|unknown model|no such model/i.test(message)) {
    code = "MODEL_NOT_FOUND";
  }

  return new ProviderError({ code, provider, model, hint: hintForCode(code) });
}
