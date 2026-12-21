import type { Block, LLMProvider, Msg, ToolDef } from "./provider.js";
import { analyzeLanguage } from "../domain/language.js";
import { detectInjection } from "../domain/injection.js";
import { parseDate } from "../domain/dates.js";
import { locateQuote } from "../domain/locator.js";

const VAGUE_WORDS = [
  "modern", "simple", "quickly", "asap", "clean", "user-friendly", "fast",
  "a few", "soon", "later", "nice", "professional", "elegant", "sleek",
  "intuitive", "beautiful", "stunning", "cool", "awesome", "basic", "easy",
  "soon", "eventually", "somehow", "someway", "somewhat", "reasonably",
  "fairly", "pretty", "quite", "very", "really", "good", "great", "nice",
];

type SourceEntry = { label: string; text: string };
type Clause = { sourceLabel: string; quote: string };

type ChecklistEntry = {
  key: string;
  statement: string;
  category: "functional" | "design" | "schedule" | "commercial" | "technical" | "content" | "acceptance" | "integration" | "other";
  mentioned: RegExp;
  rationale: string;
};

const CHECKLIST: Record<string, ChecklistEntry[]> = {
  website: [
    { key: "acceptance_criteria", statement: "Acceptance criteria", category: "acceptance", mentioned: /accept|done|criteria|sign.?off|test/i, rationale: "Nobody has defined what done means for this project." },
    { key: "deadline", statement: "Deadline and launch date", category: "schedule", mentioned: /deadline|launch|timeline|date|when|by\b/i, rationale: "No date or deadline was given, so the schedule cannot be confirmed." },
    { key: "content_owner", statement: "Who provides product photos and descriptions", category: "content", mentioned: /content|photo|image|copy|product (data|info|description|photo)|who will provide|supplier/i, rationale: "Late product content can stall the build and the launch." },
    { key: "payment_checkout", statement: "Payment and checkout scope", category: "functional", mentioned: /payment|checkout|cart|stripe|paypal|transaction|billing/i, rationale: "It is unclear which payment methods and checkout steps are required." },
    { key: "catalogue_size", statement: "Catalogue size", category: "functional", mentioned: /catalog|product|item|sku|inventory|how many|range of/i, rationale: "The number of products affects design, data entry and cost." },
    { key: "hosting_domain", statement: "Hosting, domain and accounts", category: "technical", mentioned: /host|domain|server|deploy|dns|account/i, rationale: "Nobody has said who owns the domain, hosting and related accounts." },
    { key: "budget", statement: "Budget range", category: "commercial", mentioned: /budget|cost|price|quote|fee|spend|money/i, rationale: "No budget range was given, so scope cannot be weighed against cost." },
    { key: "platform", statement: "Target devices and browsers", category: "technical", mentioned: /platform|device|browser|mobile|ios|android|responsive|desktop/i, rationale: "The supported devices and browsers are not specified." },
    { key: "revisions", statement: "Number of revision rounds", category: "commercial", mentioned: /revision|change request|amend|iterat/i, rationale: "The number of included revision rounds is not defined." },
    { key: "ownership", statement: "Ownership and licensing", category: "commercial", mentioned: /owner|licens|copyright|intellectual property|\bip\b/i, rationale: "Ownership and licensing of the final work is not stated." },
  ],
  app: [
    { key: "acceptance_criteria", statement: "Acceptance criteria", category: "acceptance", mentioned: /accept|done|criteria|sign.?off|test/i, rationale: "Nobody has defined what done means for this project." },
    { key: "deadline", statement: "Deadline and launch date", category: "schedule", mentioned: /deadline|launch|timeline|date|when|by\b/i, rationale: "No date or deadline was given, so the schedule cannot be confirmed." },
    { key: "content_owner", statement: "Who provides content and assets", category: "content", mentioned: /content|photo|image|copy|asset|who will provide/i, rationale: "Late content and assets can stall the build." },
    { key: "platform", statement: "Target platforms and store accounts", category: "technical", mentioned: /platform|ios|android|store|device|browser/i, rationale: "The target platforms and store accounts are not specified." },
    { key: "hosting_domain", statement: "Hosting, accounts and backend", category: "technical", mentioned: /host|domain|server|deploy|account|backend|api/i, rationale: "Nobody has said who owns hosting, accounts and the backend." },
    { key: "budget", statement: "Budget range", category: "commercial", mentioned: /budget|cost|price|quote|fee|spend/i, rationale: "No budget range was given, so scope cannot be weighed against cost." },
    { key: "ownership", statement: "Ownership and licensing", category: "commercial", mentioned: /owner|licens|copyright|intellectual property|\bip\b/i, rationale: "Ownership and licensing of the final work is not stated." },
  ],
  branding: [
    { key: "acceptance_criteria", statement: "Acceptance criteria", category: "acceptance", mentioned: /accept|done|criteria|sign.?off|test/i, rationale: "Nobody has defined what done means for this project." },
    { key: "deadline", statement: "Deadline", category: "schedule", mentioned: /deadline|launch|timeline|date|when|by\b/i, rationale: "No date or deadline was given, so the schedule cannot be confirmed." },
    { key: "content_owner", statement: "Who provides brand material", category: "content", mentioned: /content|existing|logo|brand|asset|who will provide/i, rationale: "It is unclear which existing brand material can be used." },
    { key: "revisions", statement: "Number of revision rounds", category: "commercial", mentioned: /revision|change request|amend|iterat/i, rationale: "The number of included revision rounds is not defined." },
    { key: "ownership", statement: "Ownership and licensing", category: "commercial", mentioned: /owner|licens|copyright|intellectual property|\bip\b/i, rationale: "Ownership and licensing of the final work is not stated." },
    { key: "budget", statement: "Budget range", category: "commercial", mentioned: /budget|cost|price|quote|fee|spend/i, rationale: "No budget range was given, so scope cannot be weighed against cost." },
  ],
  content: [
    { key: "acceptance_criteria", statement: "Acceptance criteria", category: "acceptance", mentioned: /accept|done|criteria|sign.?off|test/i, rationale: "Nobody has defined what done means for this project." },
    { key: "deadline", statement: "Deadline", category: "schedule", mentioned: /deadline|launch|timeline|date|when|by\b/i, rationale: "No date or deadline was given, so the schedule cannot be confirmed." },
    { key: "content_owner", statement: "Who provides source material", category: "content", mentioned: /content|source|material|who will provide|expert|interview/i, rationale: "It is unclear who supplies the source material." },
    { key: "budget", statement: "Budget range", category: "commercial", mentioned: /budget|cost|price|quote|fee|spend|per (word|article)/i, rationale: "No budget range was given, so scope cannot be weighed against cost." },
    { key: "ownership", statement: "Ownership and licensing", category: "commercial", mentioned: /owner|licens|copyright|intellectual property|\bip\b/i, rationale: "Ownership and licensing of the final work is not stated." },
  ],
  other: [
    { key: "acceptance_criteria", statement: "Acceptance criteria", category: "acceptance", mentioned: /accept|done|criteria|sign.?off|test/i, rationale: "Nobody has defined what done means for this project." },
    { key: "deadline", statement: "Deadline", category: "schedule", mentioned: /deadline|launch|timeline|date|when|by\b/i, rationale: "No date or deadline was given, so the schedule cannot be confirmed." },
    { key: "content_owner", statement: "Who provides content and assets", category: "content", mentioned: /content|photo|image|copy|asset|who will provide/i, rationale: "Late content and assets can stall the work." },
    { key: "budget", statement: "Budget range", category: "commercial", mentioned: /budget|cost|price|quote|fee|spend/i, rationale: "No budget range was given, so scope cannot be weighed against cost." },
    { key: "platform", statement: "Target platform", category: "technical", mentioned: /platform|device|browser|mobile|ios|android|responsive/i, rationale: "The target platform is not specified." },
    { key: "hosting_domain", statement: "Hosting, domain and accounts", category: "technical", mentioned: /host|domain|server|deploy|account/i, rationale: "Nobody has said who owns hosting, domain and accounts." },
  ],
};

const ECOMMERCE = /e-?commerce|online store|web shop|\bshop\b|\bstore\b|shopping|cart|checkout|product listing/i;

function detectProjectType(text: string): keyof typeof CHECKLIST {
  const lower = text.toLowerCase();
  if (/\bapp\b|mobile|ios|android/.test(lower) && !/website|web site|webpage|web page/.test(lower)) return "app";
  if (/logo|brand|branding|identity/.test(lower)) return "branding";
  if (/blog|article|content (site|writing)|copywriting/.test(lower)) return "content";
  if (/website|web site|webpage|web page|e-?commerce|online store|web shop|\bshop\b|\bstore\b|landing/.test(lower)) return "website";
  return "other";
}

function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0);
}

function splitClauses(sentence: string): string[] {
  const parts = sentence.split(/[,;:]|\s+(?:and|but|with|plus|also)\s+/i);
  return parts.map((part) => part.trim()).filter((part) => part.length >= 3);
}

function extractClauses(sources: SourceEntry[]): Clause[] {
  const clauses: Clause[] = [];
  for (const source of sources) {
    for (const sentence of splitSentences(source.text)) {
      if (detectInjection(sentence)) continue;
      for (const clause of splitClauses(sentence)) {
        if (detectInjection(clause)) continue;
        clauses.push({ sourceLabel: source.label, quote: clause });
      }
    }
  }
  return clauses;
}

function cleanStatement(clause: string): string {
  let statement = clause
    .replace(/^(?:please\s+)?(?:can|could|would)\s+you\s+/i, "")
    .replace(/^(?:i|we)\s+(?:need|want|would like|'d like|like)\s+(?:to\s+)?/i, "")
    .replace(/^need\s+to\s+/i, "")
    .replace(/^(?:and|but|with|plus|also)\s+/i, "")
    .replace(/[.\s]+$/, "")
    .trim();
  if (statement.length === 0) statement = clause.trim();
  return statement.slice(0, 200);
}

function vagueHit(clause: string): string | null {
  const lower = clause.toLowerCase();
  for (const word of VAGUE_WORDS) {
    if (new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(lower)) {
      return word;
    }
  }
  return null;
}

type ItemCategory = "functional" | "design" | "schedule" | "commercial" | "technical" | "content" | "acceptance" | "integration" | "other";

function guessCategory(clause: string): ItemCategory {
  const lower = clause.toLowerCase();
  if (/launch|deadline|timeline|schedule|deliver|date\b|by \w+day|month/.test(lower)) return "schedule";
  if (/budget|cost|price|payment|fee|commercial|sell|buy|quote/.test(lower)) return "commercial";
  if (/design|look|feel|colou?r|theme|ui|ux|style|layout|font|visual/.test(lower)) return "design";
  if (/photo|image|content|copy|text|blog|product description|asset/.test(lower)) return "content";
  if (/host|domain|server|deploy|technical|api|integrat|database/.test(lower)) return "technical";
  if (/dashboard|login|search|filter|cart|checkout|listing|page|feature|function|website|web site|webpage|web page|app|store|shop|ecommerce|e-commerce|form|gallery/.test(lower)) return "functional";
  return "other";
}

function isColorTheme(clause: string): boolean {
  return /colou?r|theme|palette/.test(clause) && guessCategory(clause) === "design";
}

function clauseAssessment(clause: string): { status: "Confirmed" | "Unclear" | "Excluded"; rationale: string } {
  const language = analyzeLanguage(clause);
  if (language.negation.length > 0) {
    return { status: "Excluded", rationale: "The client explicitly excludes this from scope." };
  }
  const vague = vagueHit(clause);
  if (vague) {
    return {
      status: "Unclear",
      rationale: `The term "${vague}" leaves a hidden decision unspecified.`,
    };
  }
  if (language.condition.length > 0 || language.hedges.length > 0) {
    const marker = [...language.condition, ...language.hedges][0];
    return {
      status: "Unclear",
      rationale: `The word "${marker}" makes this conditional, so the decision stays open.`,
    };
  }
  if (isColorTheme(clause)) {
    return {
      status: "Unclear",
      rationale: "The exact shade and which screens use it are not specified.",
    };
  }
  return { status: "Confirmed", rationale: "Stated directly by the client." };
}

function riskFor(status: string, category: string): { s: number; t: number; c: number; d: number } {
  const base: Record<string, [number, number, number, number]> = {
    schedule: [1, 2, 1, 1],
    commercial: [1, 1, 2, 1],
    content: [1, 1, 1, 2],
    design: [1, 1, 1, 1],
  };
  const dims = base[category] ?? [1, 1, 1, 1];
  const s = status === "Missing" ? Math.min(2, dims[0] + 1) : dims[0];
  return { s, t: dims[1], c: dims[2], d: dims[3] };
}

const RISK_REASONS = {
  s: "This may change the project scope if it is decided differently.",
  t: "This can affect the schedule or launch plan.",
  c: "This may change the commercial cost or terms.",
  d: "This choice can affect other components or decisions.",
};

const QUESTION_TEMPLATES = [
  (ref: string) => `What specific decision should we record for ${ref}?`,
  (ref: string) => `Which option should apply to ${ref}, and who confirms it?`,
  (ref: string) => `What is still undecided about ${ref}?`,
];

function extractSources(system: string): SourceEntry[] {
  return Array.from(system.matchAll(/<source\s+id="([^"]*)">([\s\S]*?)<\/source>/g)).map((match) => ({
    label: match[1],
    text: match[2].replace(/<\\\/source/g, "</source"),
  }));
}

function extractAgent(system: string): string {
  return system.match(/\[\[agent:([^\]]+)\]\]/)?.[1] ?? "unknown";
}

function toolResults(messages: Msg[]): unknown[] {
  const results: unknown[] = [];
  for (const message of messages) {
    for (const block of message.content) {
      if (block.type !== "tool_result") continue;
      try {
        results.push(JSON.parse(block.content) as unknown);
      } catch {
        results.push(null);
      }
    }
  }
  return results;
}

function findRefList(messages: Msg[]): Array<Record<string, unknown>> {
  for (const result of toolResults(messages)) {
    if (!Array.isArray(result)) continue;
    const items = result.filter((entry): entry is Record<string, unknown> =>
      typeof entry === "object" && entry !== null && "ref" in entry,
    );
    if (items.length > 0) return items;
  }
  return [];
}

type ReplyPlan =
  | { tool: "propose_change"; input: Record<string, unknown> }
  | { tool: "flag_conflict"; input: Record<string, unknown> }
  | { tool: "mark_repeat"; input: Record<string, unknown> };

function overlapScore(sentence: string, statement: string): number {
  const words = (value: string) =>
    new Set(value.toLowerCase().match(/[a-z]{4,}/g) ?? []);
  const a = words(sentence);
  const b = words(statement);
  let score = 0;
  for (const word of a) if (b.has(word)) score += 1;
  return score;
}

function buildReplyPlan(ledger: Array<Record<string, unknown>>, replyText: string, sourceLabel: string): ReplyPlan[] {
  const approved = ledger.filter((item) =>
    item.ref && typeof item.ref === "string"
    && (item.status === "Confirmed" || item.status === "Unclear" || item.status === "Missing"),
  );
  const plans: ReplyPlan[] = [];
  const sentences = splitSentences(replyText).filter((sentence) => !detectInjection(sentence));

  const scheduleItem = approved.find((item) =>
    item.category === "schedule" || parseDate(String(item.quote ?? "")).kind !== "none",
  );
  const datedSentence = sentences.find((sentence) => parseDate(sentence).kind === "full");
  if (scheduleItem && datedSentence && typeof scheduleItem.ref === "string") {
    const before = parseDate(String(scheduleItem.quote ?? ""));
    const after = parseDate(datedSentence);
    const location = locateQuote(replyText, datedSentence);
    if (location.found && after.kind === "full") {
      if (before.kind === "full" && before.iso !== after.iso) {
        plans.push({
          tool: "flag_conflict",
          input: {
            ref: scheduleItem.ref,
            sourceLabel,
            quote: location.exact,
            description: `The reply gives a different date (${after.iso}) than the approved item (${before.iso ?? "not a full date"}).`,
          },
        });
      } else if (scheduleItem.status === "Unclear" || scheduleItem.status === "Missing") {
        plans.push({
          tool: "propose_change",
          input: {
            ref: scheduleItem.ref,
            newStatus: "Confirmed",
            sourceLabel,
            quote: location.exact,
            rationale: "The reply supplies the previously open date.",
          },
        });
      }
    }
  }

  for (const sentence of sentences) {
    if (plans.length >= 3) break;
    if (parseDate(sentence).kind === "full" && plans.some((plan) => plan.tool !== "mark_repeat")) continue;
    const location = locateQuote(replyText, sentence);
    if (!location.found) continue;
    const target = approved
      .map((item) => ({ item, score: overlapScore(sentence, String(item.statement ?? "")) }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score)[0]?.item;
    if (!target || typeof target.ref !== "string") continue;
    const definite = /\b(definitely|confirmed|yes|we need|include|must have)\b/i.test(sentence);
    if (target.status === "Unclear" && definite) {
      plans.push({
        tool: "propose_change",
        input: {
          ref: target.ref,
          newStatus: "Confirmed",
          sourceLabel,
          quote: location.exact,
          rationale: "The reply confirms the previously open item.",
        },
      });
    } else if (target.status === "Confirmed") {
      plans.push({
        tool: "mark_repeat",
        input: { ref: target.ref, sourceLabel, quote: location.exact },
      });
    }
  }
  return plans.slice(0, 3);
}

function response(content: Block[]) {
  return {
    content,
    stopReason: content.some((block) => block.type === "tool_use") ? "tool_use" as const : "end_turn" as const,
    usage: { input: 0, output: 0 },
  };
}

function toolUse(name: string, input: unknown, id: string): Block {
  return { type: "tool_use", id, name, input };
}

export class RulesProvider implements LLMProvider {
  readonly providerId = "rules";
  readonly modelId = "rules-1.0";

  private steps: Record<string, number> = {};
  private clauses: Clause[] | null = null;
  private missingPlan: Array<Record<string, unknown>> | null = null;
  private replyPlan: ReplyPlan[] | null = null;

  async chat(req: {
    system: string;
    messages: Msg[];
    tools: ToolDef[];
    maxTokens: number;
    timeoutMs: number;
  }) {
    const agent = extractAgent(req.system);
    const step = this.steps[agent] ?? 0;
    this.steps[agent] = step + 1;
    const sources = extractSources(req.system);
    const id = `rules-${agent}-${step}`;

    if (agent === "extractor") {
      if (!this.clauses) this.clauses = extractClauses(sources);
      const clause = this.clauses[step];
      if (!clause) {
        return response([toolUse("finish", { summary: "Extracted requirements with the deterministic rules engine." }, id)]);
      }
      const category = guessCategory(clause.quote);
      const assessment = clauseAssessment(clause.quote);
      return response([toolUse("propose_item", {
        statement: cleanStatement(clause.quote),
        category,
        status: assessment.status,
        sourceLabel: clause.sourceLabel,
        quote: clause.quote,
        rationale: assessment.rationale,
      }, id)]);
    }

    if (agent === "validator") {
      if (step === 0) return response([toolUse("list_items", {}, id)]);
      const items = findRefList(req.messages)
        .filter((item) => item.review_state === "pending" || item.reviewState === "pending");
      const refs = items.map((item) => String(item.ref)).filter((ref) => /^R\d+$/.test(ref));
      if (step <= refs.length) {
        return response([toolUse("verify_quote", { ref: refs[step - 1] }, id)]);
      }
      return response([toolUse("finish", { summary: "Verified pending items with the rules engine." }, id)]);
    }

    if (agent === "gap_finder") {
      if (!this.missingPlan) {
        const text = sources.map((source) => source.text).join("\n");
        const ecommerce = ECOMMERCE.test(text);
        const type = detectProjectType(text);
        const entries = CHECKLIST[type].filter((entry) => {
          if (!ecommerce && (entry.key === "payment_checkout" || entry.key === "catalogue_size")) return false;
          return !entry.mentioned.test(text);
        });
        this.missingPlan = entries.slice(0, 6).map((entry) => ({
          checklistKey: entry.key,
          statement: entry.statement,
          category: entry.category,
          reason: entry.rationale,
        }));
      }
      const entry = this.missingPlan[step];
      if (!entry) {
        return response([toolUse("finish", { summary: "Checked the source against the missing-information checklist." }, id)]);
      }
      return response([toolUse("propose_missing_item", entry, id)]);
    }

    if (agent === "risk") {
      if (step === 0) return response([toolUse("list_open_items", {}, id)]);
      const items = findRefList(req.messages);
      const open = items.filter((item) =>
        (item.status === "Unclear" || item.status === "Missing")
        && (item.risk === null || item.risk === undefined),
      );
      const target = open[step - 1];
      if (!target || typeof target.ref !== "string") {
        return response([toolUse("finish", { summary: "Scored open items with the rules engine." }, id)]);
      }
      const dims = riskFor(String(target.status), String(target.category));
      return response([toolUse("submit_scores", {
        ref: target.ref,
        s: dims.s,
        t: dims.t,
        c: dims.c,
        d: dims.d,
        reasons: RISK_REASONS,
      }, id)]);
    }

    if (agent === "clarification") {
      if (step === 0) return response([toolUse("get_ranked_open_items", {}, id)]);
      const ranked = findRefList(req.messages);
      const target = ranked[step - 1];
      if (!target || typeof target.ref !== "string") {
        return response([toolUse("finish", { summary: "Drafted clarification questions with the rules engine." }, id)]);
      }
      const template = QUESTION_TEMPLATES[(step - 1) % QUESTION_TEMPLATES.length];
      return response([toolUse("draft_question", {
        ref: target.ref,
        question: template(target.ref),
      }, id)]);
    }

    if (agent === "reply") {
      if (step === 0) return response([toolUse("get_current_ledger", {}, id)]);
      if (step === 1) {
        const latest = sources.at(-1);
        return response([toolUse("read_source", { sourceLabel: latest?.label ?? "S2" }, id)]);
      }
      if (step === 2) {
        this.replyPlan = buildReplyPlan(findRefList(req.messages), sources.at(-1)?.text ?? "", sources.at(-1)?.label ?? "S2");
      }
      const plan = this.replyPlan?.[step - 3];
      if (!plan) {
        return response([toolUse("finish", { summary: "Compared the reply with the approved ledger using rules." }, id)]);
      }
      return response([toolUse(plan.tool, plan.input, id)]);
    }

    return response([toolUse("finish", { summary: "Rules engine pass complete." }, id)]);
  }
}
