import type { Block, LLMProvider, Msg, ToolDef } from "./provider.js";
import { SAMPLE_S1, SAMPLE_S2 } from "./fixtures/sample.js";
import { detectInjection } from "../domain/injection.js";
import { compareDates, parseDate } from "../domain/dates.js";

type MockState = { steps: Record<string, number> };
type PendingConflict = { ref: string; sourceLabel: string; quote: string };
type OpenItemRef = { ref: string };

export class MockProvider implements LLMProvider {
  readonly providerId = "mock";
  readonly modelId = "mock";
  private state: MockState = { steps: {} };
  private pendingConflict: PendingConflict | null = null;
  private openItemRefs: Record<string, OpenItemRef[]> = {};
  public detectedAgent = "";
  public sourceLength = 0;

  async chat(req: {
    system: string;
    messages: Msg[];
    tools: ToolDef[];
    maxTokens: number;
    timeoutMs: number;
  }) {
    const agentMatch = req.system.match(/\[\[agent:([^\]]+)\]\]/);
    const agent = agentMatch?.[1] ?? "unknown";
    this.detectedAgent = agent;
    const step = this.state.steps[agent] ?? 0;
    this.state.steps[agent] = step + 1;

    const sourceText = extractSource(req.messages) || extractSourceFromSystem(req.system);
    this.sourceLength = sourceText.length;
    const toolUse = (
      name: string,
      input: unknown,
      id = `${agent}-${step}`,
    ): Block => ({ type: "tool_use", id, name, input });

    if (agent === "reply" && sourceText !== SAMPLE_S2) {
      const sources = extractSourcesFromSystem(req.system);
      const latestSource = sources.at(-1);
      if (step === 0) return response([toolUse("get_current_ledger", {})]);
      if (step === 1) {
        return response([toolUse("read_source", { sourceLabel: latestSource?.label ?? "S2" })]);
      }
      if (step === 2 && latestSource) {
        const ledger = extractLedger(req.messages);
        const replySentences = sourceText.split(/[.!?]+/).map((value) => value.trim()).filter(Boolean);
        const replyDateSentence = replySentences.find((sentence) => parseDate(sentence).kind !== "none");
        const replyDate = replyDateSentence ? parseDate(replyDateSentence) : null;
        const target = replyDate
          ? ledger.find((item) =>
              /date|launch/i.test(`${item.statement} ${item.quote ?? ""}`)
              && item.ref
              && (item.status === "Unclear" || parseDate(item.quote ?? "").kind !== "none"),
            )
          : undefined;
        if (target && replyDateSentence && replyDate) {
          const previousDate = parseDate(target.quote ?? "");
          const quote = replyDateSentence;
          if (
            previousDate.kind === "full"
            && replyDate.kind === "full"
            && compareDates(previousDate, replyDate) === "different"
          ) {
            this.pendingConflict = { ref: target.ref, sourceLabel: latestSource.label, quote };
            return response([toolUse("detect_conflict", {
              ref: target.ref,
              sourceLabel: latestSource.label,
              quote,
            })]);
          }
          if (previousDate.kind !== "full" && target.status === "Unclear") {
            return response([toolUse("propose_change", {
              ref: target.ref,
              newStatus: "Confirmed",
              sourceLabel: latestSource.label,
              quote,
              rationale: "The reply specifies the previously open date.",
            })]);
          }
          return response([toolUse("mark_repeat", {
            ref: target.ref,
            sourceLabel: latestSource.label,
            quote,
          })]);
        }
      }
      if (step === 3 && this.pendingConflict && latestSource) {
        const conflict = extractLatestToolResult(req.messages);
        const pending = this.pendingConflict;
        this.pendingConflict = null;
        if (isConflictResult(conflict)) {
          return response([toolUse("flag_conflict", {
            ...pending,
            description: conflict.detail,
          })]);
        }
      }
      return response([toolUse("finish", { summary: "Compared the reply with the approved ledger." })]);
    }

    if (agent === "risk" && sourceText !== SAMPLE_S1) {
      if (step === 0) return response([toolUse("list_open_items", {})]);
      if (!this.openItemRefs[agent]) this.openItemRefs[agent] = extractRefs(req.messages);
      const current = this.openItemRefs[agent][step - 1];
      if (current) {
        return response([toolUse("submit_scores", {
          ref: current.ref,
          s: 1,
          t: 1,
          c: 1,
          d: 1,
          reasons: {
            s: "This uncertainty could change the scope.",
            t: "This uncertainty may affect the schedule.",
            c: "This decision could change the project cost.",
            d: "This choice may affect another component.",
          },
        })]);
      }
      return response([toolUse("finish", { summary: "Scored all open items." })]);
    }

    if (agent === "clarification" && sourceText !== SAMPLE_S1) {
      if (step === 0) return response([toolUse("get_ranked_open_items", {})]);
      if (!this.openItemRefs[agent]) this.openItemRefs[agent] = extractRefs(req.messages);
      const current = this.openItemRefs[agent][step - 1];
      if (current) {
        return response([toolUse("draft_question", {
          ref: current.ref,
          question: `What specific details should we use for ${current.ref}?`,
        })]);
      }
      return response([toolUse("finish", { summary: "Drafted a question for each ranked open item." })]);
    }

    if (sourceText === SAMPLE_S1) {
      if (agent === "extractor") {
        const proposals = [
          ["R1", "Build a website", "functional", "Confirmed", "Build a modern website", "Explicitly requested website build"],
          ["R2", "Modern visual style", "design", "Unclear", "modern", "Modern has no visual criteria"],
          ["R3", "Launch date", "schedule", "Unclear", "Launch by March", "The month has no day or year"],
          ["R4", "Product listings", "functional", "Confirmed", "Include product listings", "Listings are explicitly included"],
          ["R5", "Online payments", "functional", "Excluded", "I do not want online payments", "The client explicitly excludes payments"],
          ["R6", "Admin dashboard", "functional", "Unclear", "We may need an admin dashboard later", "The need is conditional"],
        ] as const;
        if (step < proposals.length) {
          const [, statement, category, status, quote, rationale] = proposals[step];
          return response([toolUse("propose_item", {
            statement,
            category,
            status,
            sourceLabel: "S1",
            quote,
            rationale,
          })]);
        }
        return response([toolUse("finish", { summary: "Extracted the initial requirements." })]);
      }

      if (agent === "gap_finder") {
        const gaps = [
          ["acceptance_criteria", "Acceptance criteria", "acceptance", "nobody has defined what done means"],
          ["content_owner", "Who provides product text and photos", "content", "late product photos can stall listing pages"],
        ] as const;
        if (step < gaps.length) {
          const [checklistKey, statement, category, reason] = gaps[step];
          return response([toolUse("propose_missing_item", {
            checklistKey,
            statement,
            category,
            reason,
          })]);
        }
        return response([toolUse("finish", { summary: "Found the initial missing information." })]);
      }

      if (agent === "risk") {
        const scores = [
          ["R6", 2, 1, 2, 2],
          ["R3", 1, 2, 1, 1],
          ["R8", 1, 2, 1, 1],
          ["R7", 2, 1, 1, 1],
          ["R2", 1, 1, 1, 1],
        ] as const;
        if (step < scores.length) {
          const [ref, s, t, c, d] = scores[step];
          return response([toolUse("submit_scores", {
            ref,
            s,
            t,
            c,
            d,
            reasons: {
              s: "This may change project scope.",
              t: "This can affect planning.",
              c: "This may change the quote.",
              d: "This can affect one or more components.",
            },
          })]);
        }
        return response([toolUse("finish", { summary: "Scored the open items." })]);
      }

      if (agent === "clarification") {
        const questions = [
          ["R6", "Should the admin dashboard be included in the launch scope?"],
          ["R3", "Which full launch date in March should we use?"],
          ["R8", "Who will provide the product text and photos?"],
          ["R7", "What should count as complete and accepted?"],
          ["R2", "What visual references define modern for this project?"],
        ] as const;
        if (step < questions.length) {
          const [ref, question] = questions[step];
          return response([toolUse("draft_question", { ref, question })]);
        }
        return response([toolUse("finish", { summary: "Drafted ranked clarification questions." })]);
      }
    }

    if (sourceText === SAMPLE_S2 && agent === "reply") {
      if (step === 0) {
        return response([toolUse("propose_change", {
          ref: "R6",
          newStatus: "Confirmed",
          newStatement: "Admin dashboard",
          sourceLabel: "S2",
          quote: "We definitely need an admin dashboard for managing products",
          rationale: "The reply makes the dashboard requirement definite.",
        })]);
      }
      if (step === 1) {
        return response([toolUse("propose_change", {
          ref: "R3",
          newStatus: "Confirmed",
          newStatement: "Launch date",
          sourceLabel: "S2",
          quote: "The launch date is March 15, 2027",
          rationale: "The reply gives a full launch date.",
        })]);
      }
      return response([toolUse("finish", { summary: "Compared the reply with the approved ledger." })]);
    }

    if (agent === "extractor") {
      const sentences = sourceText
        .split(/[.!?]+/)
        .map((sentence) => sentence.trim())
        .filter((sentence) => sentence.length > 0 && !detectInjection(sentence));
      if (step < sentences.length) {
        const statement = sentences[step].slice(0, 200);
        const status = /\b(do not|don't|dont|without|exclude|skip|no need)\b/i.test(statement)
          ? "Excluded"
          : /\b(may|might|maybe|later|if|depends)\b/i.test(statement)
            ? "Unclear"
            : "Confirmed";
        return response([toolUse("propose_item", {
          statement,
          category: "other",
          status,
          sourceLabel: "S1",
          quote: statement,
          rationale: "Proposed by the deterministic mock provider",
        })]);
      }
    }

    if (agent === "gap_finder") {
      if (step === 0) {
        return response([toolUse("propose_missing_item", {
          checklistKey: "acceptance_criteria",
          statement: "Acceptance criteria",
          category: "acceptance",
          reason: "The client has not defined what done means.",
        })]);
      }
    }

    return response([toolUse("finish", { summary: "Mock agent pass complete." })]);
  }
}

function extractSource(messages: Msg[]): string {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    for (const block of messages[index].content) {
      if (block.type !== "text") continue;
      const match = block.text.match(/<source\s+id="[^"]*">([\s\S]*?)<\/source>/);
      if (match) return match[1].replace(/<\\\/source/g, "</source");
    }
  }
  return "";
}

function extractSourceFromSystem(system: string): string {
  return extractSourcesFromSystem(system).at(-1)?.text ?? "";
}

function extractSourcesFromSystem(system: string): Array<{ label: string; text: string }> {
  return Array.from(system.matchAll(/<source\s+id="([^"]*)">([\s\S]*?)<\/source>/g)).map((match) => ({
    label: match[1],
    text: match[2].replace(/<\\\/source/g, "</source"),
  }));
}

function extractLedger(messages: Msg[]): Array<{ ref: string; statement: string; status: string; quote: string | null }> {
  for (const result of toolResults(messages).reverse()) {
    if (!Array.isArray(result)) continue;
    return result.filter((item): item is { ref: string; statement: string; status: string; quote: string | null } =>
      typeof item === "object"
      && item !== null
      && "ref" in item
      && typeof item.ref === "string"
      && "statement" in item
      && typeof item.statement === "string"
      && "status" in item
      && typeof item.status === "string"
      && "quote" in item
      && (typeof item.quote === "string" || item.quote === null),
    );
  }
  return [];
}

function extractRefs(messages: Msg[]): OpenItemRef[] {
  for (const result of toolResults(messages).reverse()) {
    if (!Array.isArray(result)) continue;
    return result.filter((item): item is OpenItemRef =>
      typeof item === "object"
      && item !== null
      && "ref" in item
      && typeof item.ref === "string",
    );
  }
  return [];
}

function extractLatestToolResult(messages: Msg[]): unknown {
  return toolResults(messages).at(-1);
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

function isConflictResult(value: unknown): value is { conflict: true; detail: string } {
  return typeof value === "object"
    && value !== null
    && "conflict" in value
    && value.conflict === true
    && "detail" in value
    && typeof value.detail === "string";
}

function response(content: Block[]) {
  return {
    content,
    stopReason: "tool_use" as const,
    usage: { input: 0, output: 0 },
  };
}
