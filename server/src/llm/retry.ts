export function shouldRetry(error: unknown): boolean {
  if (error instanceof Error && /timeout|aborted/i.test(error.message)) return true;
  const status = (error as { status?: number })?.status;
  return status === 429 || (typeof status === "number" && status >= 500);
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
      attempt += 1;
    }
  }
}
