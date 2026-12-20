import type { Status } from "../../../shared/dist/schemas.js";

export type LanguageAnalysis = {
  negation: string[];
  condition: string[];
  hedges: string[];
  dates: string[];
  suggestedStatus: Status | null;
};

const negationPatterns = [
  /\bdo not\b/i,
  /\bdon't\b/i,
  /\bdont\b/i,
  /\bdoes not\b/i,
  /\bdoesn't\b/i,
  /\bwill not\b/i,
  /\bwon't\b/i,
  /\bnot need\b/i,
  /\bno need\b/i,
  /\bnever\b/i,
  /\bwithout\b/i,
  /\bexclude\b/i,
  /\bexcluding\b/i,
  /\bexcept\b/i,
  /\bno\s+[a-z]/i,
  /\bnot want\b/i,
  /\brule out\b/i,
  /\bout of scope\b/i,
  /\bskip\b/i,
];

const conditionPatterns = [
  /\bmay\b/i,
  /\bmight\b/i,
  /\bmaybe\b/i,
  /\bperhaps\b/i,
  /\bpossibly\b/i,
  /\bprobably\b/i,
  /\bcould\b/i,
  /\bif\b/i,
  /\blater\b/i,
  /\beventually\b/i,
  /\bsomeday\b/i,
  /\btbd\b/i,
  /\bto be decided\b/i,
  /\bnot sure\b/i,
  /\bdepends\b/i,
  /\bwe'll see\b/i,
  /\bsomething like\b/i,
  /\bideally\b/i,
  /\bnice to have\b/i,
];

export function analyzeLanguage(quote: string): LanguageAnalysis {
  const negation = negationPatterns
    .map((pattern) => quote.match(pattern)?.[0])
    .filter((value): value is string => Boolean(value));
  const condition = conditionPatterns
    .map((pattern) => quote.match(pattern)?.[0])
    .filter((value): value is string => Boolean(value));
  const hedges = /\b(quickly|asap|soon|fast)\b/i.exec(quote)?.[0]
    ? [/\b(quickly|asap|soon|fast)\b/i.exec(quote)![0]]
    : [];
  const dates = quote.match(/\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|\d{4}-\d{2}-\d{2}|\d{1,2}[/-]\d{1,2}[/-]\d{2,4})\b/gi) ?? [];

  const suggestedStatus: Status | null = negation.length > 0
    ? "Excluded"
    : condition.length > 0
      ? "Unclear"
      : null;

  return { negation, condition, hedges, dates, suggestedStatus };
}
