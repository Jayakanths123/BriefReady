import { ProviderError, RETRYABLE_CODES } from "./errors.js";

export function shouldRetry(error: unknown): boolean {
  if (error instanceof ProviderError) {
    return RETRYABLE_CODES.has(String(error.rootCause.code));
  }
  if (error instanceof Error && /timeout|aborted/i.test(error.message)) return true;
  const status = (error as { status?: number })?.status;
  return status === 429 || (typeof status === "number" && status >= 500);
}

function retryDelayMs(error: unknown, attempt: number): number {
  if (error instanceof ProviderError && typeof error.retryAfterMs === "number") {
    return Math.min(error.retryAfterMs, 30_000);
  }
  const base = Math.min(250 * 2 ** attempt, 2000);
  return base + Math.floor(Math.random() * 100);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function withRetry<T>(
  operation: () => Promise<T>,
  retries: number,
): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await operation();
    } catch (error) {
      if (attempt >= retries || !shouldRetry(error)) throw error;
      await sleep(retryDelayMs(error, attempt));
      attempt += 1;
    }
  }
}
