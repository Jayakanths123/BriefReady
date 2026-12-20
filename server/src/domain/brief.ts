import type { Item } from "../../../shared/dist/schemas.js";

type BriefInput = {
  title: string;
  version: number;
  date: Date;
  sourceLabels: string[];
  items: Item[];
};

export function generateBrief(input: BriefInput): string {
  const date = input.date.toISOString().slice(0, 10);
  const approved = input.items
    .filter((item) => item.reviewState === "approved" || item.reviewState === "edited")
    .sort((a, b) => Number(a.ref.slice(1)) - Number(b.ref.slice(1)));

  const inScope = approved.filter((item) => item.status === "Confirmed");
  const outScope = approved.filter((item) => item.status === "Excluded");
  const open = approved.filter((item) => item.status === "Unclear" || item.status === "Missing");

  const section = (heading: string, lines: string[]) =>
    `## ${heading}\n${lines.length ? lines.join("\n") : "None."}`;

  const inScopeLines = inScope.map((item) =>
    `- ${item.ref} ${item.statement}. "${item.quote}" (${item.sourceLabel})`,
  );
  const outScopeLines = outScope.map((item) =>
    `- ${item.ref} ${item.statement}. "${item.quote}" (${item.sourceLabel})`,
  );
  const openLines = open.map((item) =>
    item.status === "Missing"
      ? `- ${item.ref} ${item.statement}. ${item.rationale}`
      : `- ${item.ref} ${item.statement}. "${item.quote}" (${item.sourceLabel})`,
  );
  const sources = input.sourceLabels.map((label) =>
    label === "S1" ? "- S1 (request)" : `- ${label} (reply)`,
  );

  return [
    `# Project brief: ${input.title}`,
    `Version ${input.version} · ${date}`,
    "",
    section("In scope", inScopeLines),
    "",
    section("Out of scope", outScopeLines),
    "",
    section("Open decisions (To be confirmed)", openLines),
    "",
    "## Sources",
    sources.length ? sources.join("\n") : "- None.",
  ].join("\n");
}
