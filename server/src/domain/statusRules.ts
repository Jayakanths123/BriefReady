import type { Item } from "../../../shared/dist/schemas.js";
import { analyzeLanguage } from "./language.js";
import { locateQuote } from "./locator.js";
import { parseDate } from "./dates.js";

export type SourceInput = { label: string; text: string };

export type StatusValidation = {
  ok: boolean;
  errors: string[];
  forcedStatus?: Item["status"];
  addFlags: string[];
};

export function validateItem(
  item: Item,
  sources: SourceInput[],
): StatusValidation {
  const errors: string[] = [];
  const addFlags: string[] = [];

  if (item.status === "Missing") {
    if (item.evidenceType !== "absence" || item.quote !== null || item.rationale.length < 15) {
      errors.push("Missing items require absence evidence and a rationale of at least 15 characters");
    }
    if (item.flags.includes("unsupported") || item.flags.includes("unverified") || item.flags.includes("reextract_exhausted")) {
      addFlags.push("blocked");
    }
    return { ok: errors.length === 0, errors, addFlags };
  }

  if (item.evidenceType !== "quote" || item.sourceLabel === null || item.quote === null) {
    errors.push("Non-Missing items require verified quote evidence");
  } else {
    const source = sources.find((entry) => entry.label === item.sourceLabel);
    if (!source) {
      errors.push("Source not found");
    } else {
      const location = locateQuote(source.text, item.quote);
      if (!location.found
        || location.start !== item.startOffset
        || location.end !== item.endOffset
        || source.text.slice(location.start, location.end) !== item.quote) {
        errors.push("Quote does not match the source exactly");
      }
    }
  }

  if (item.quote) {
    const language = analyzeLanguage(item.quote);
    if (item.status === "Confirmed" && language.condition.length > 0) {
      addFlags.push("condition_conflict", "status_forced_by_rule");
      return { ok: errors.length === 0, errors, forcedStatus: "Unclear", addFlags };
    }
    if (item.status !== "Excluded" && language.negation.length > 0) {
      addFlags.push("negation_conflict", "status_forced_by_rule");
      return { ok: errors.length === 0, errors, forcedStatus: "Excluded", addFlags };
    }
    if (item.status === "Excluded" && language.negation.length === 0) {
      addFlags.push("status_forced_by_rule");
      return { ok: errors.length === 0, errors, forcedStatus: "Unclear", addFlags };
    }
  }

  if (item.category === "schedule" && item.quote) {
    const parsed = parseDate(item.quote);
    if (parsed.kind === "month" || parsed.kind === "relative") {
      addFlags.push("vague_date");
      if (item.status === "Confirmed") {
        addFlags.push("status_forced_by_rule");
        return { ok: errors.length === 0, errors, forcedStatus: "Unclear", addFlags };
      }
    }
  }

  if (item.flags.includes("unsupported") || item.flags.includes("unverified") || item.flags.includes("reextract_exhausted")) {
    addFlags.push("blocked");
  }
  return { ok: errors.length === 0, errors, addFlags };
}
