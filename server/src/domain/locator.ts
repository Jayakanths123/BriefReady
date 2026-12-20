export type LocateResult = {
  found: boolean;
  start: number;
  end: number;
  exact: string;
  occurrences: number;
  matchType: "exact" | "normalized";
};

function normalize(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, " ")
    .toLocaleLowerCase();
}

export function locateQuote(source: string, quote: string): LocateResult {
  const failed = (matchType: "exact" | "normalized" = "exact"): LocateResult => ({
    found: false,
    start: -1,
    end: -1,
    exact: "",
    occurrences: 0,
    matchType,
  });
  if (!quote || quote.trim().length === 0 || quote.length < 3 || quote.length > 300) {
    return failed();
  }

  const exactStart = source.indexOf(quote);
  if (exactStart >= 0) {
    const end = exactStart + quote.length;
    const exact = source.slice(exactStart, end);
    if (exact !== quote) throw new Error("Quote locator invariant failed");
    const occurrences = source.split(quote).length - 1;
    return { found: true, start: exactStart, end, exact, occurrences, matchType: "exact" };
  }

  const normalizedSource = normalize(source);
  const normalizedQuote = normalize(quote);
  const start = normalizedSource.indexOf(normalizedQuote);
  if (start < 0) return failed("normalized");
  const end = start + normalizedQuote.length;

  for (let candidate = 0; candidate <= source.length - quote.length; candidate += 1) {
    const windowLength = Math.max(quote.length, normalizedQuote.length);
    for (let length = Math.max(1, windowLength - 4); length <= windowLength + 8; length += 1) {
      if (candidate + length > source.length) break;
      const exact = source.slice(candidate, candidate + length);
      if (normalize(exact) === normalizedQuote) {
        if (source.slice(candidate, candidate + length) !== exact) throw new Error("Quote invariant failed");
        return {
          found: true,
          start: candidate,
          end: candidate + length,
          exact,
          occurrences: 1,
          matchType: "normalized",
        };
      }
    }
  }
  return failed("normalized");
}
