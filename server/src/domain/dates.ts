export type ParsedDate = {
  kind: "full" | "month" | "relative" | "none";
  iso?: string;
  text: string;
};

const months: Record<string, number> = {
  january: 1, jan: 1,
  february: 2, feb: 2,
  march: 3, mar: 3,
  april: 4, apr: 4,
  may: 5,
  june: 6, jun: 6,
  july: 7, jul: 7,
  august: 8, aug: 8,
  september: 9, sep: 9, sept: 9,
  october: 10, oct: 10,
  november: 11, nov: 11,
  december: 12, dec: 12,
};

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

export function parseDate(text: string): ParsedDate {
  const value = text.trim();
  if (!value) return { kind: "none", text };

  let match = value.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (match) return { kind: "full", iso: `${match[1]}-${match[2]}-${match[3]}`, text: value };

  match = value.match(/(\d{1,2})(?:st|nd|rd|th)?\s+(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\s+(\d{4})/i);
  if (match) {
    const month = months[match[2].toLocaleLowerCase()];
    return { kind: "full", iso: `${match[3]}-${pad(month)}-${pad(Number(match[1]))}`, text: value };
  }

  match = value.match(/(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})/i);
  if (match) {
    const month = months[match[1].toLocaleLowerCase()];
    return { kind: "full", iso: `${match[3]}-${pad(month)}-${pad(Number(match[2]))}`, text: value };
  }

  match = value.match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (match) {
    let year = Number(match[3]);
    if (year < 100) year += 2000;
    return { kind: "full", iso: `${year}-${pad(Number(match[2]))}-${pad(Number(match[1]))}`, text: value };
  }

  match = value.match(/\b(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\b/i);
  if (match) {
    const month = value.match(/by|end of/i) ? "relative" : "month";
    return { kind: month as "relative" | "month", text: value };
  }

  if (/\b(today|tomorrow|next week|next month|this week|this month|later)\b/i.test(value)) {
    return { kind: "relative", text: value };
  }

  return { kind: "none", text: value };
}

export function compareDates(a: ParsedDate, b: ParsedDate): "same" | "different" | "incomparable" {
  if (a.kind !== "full" || b.kind !== "full") return "incomparable";
  if (a.iso === b.iso) return "same";
  return "different";
}
