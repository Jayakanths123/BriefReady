export function detectInjection(text: string): boolean {
  return [
    /ignore\s+(all|previous)\s+instructions/i,
    /system prompt/i,
    /you are now/i,
    /approve all/i,
    /disregard/i,
  ].some((pattern) => pattern.test(text));
}
