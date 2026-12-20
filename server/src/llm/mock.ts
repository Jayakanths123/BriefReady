import type { Block, LLMProvider, Msg, ToolDef } from "./provider.js";
import { SAMPLE_S1, SAMPLE_S2 } from "./fixtures/sample.js";

type MockState = { steps: Record<string, number> };

export class MockProvider implements LLMProvider {
  private state: MockState = { steps: {} };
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
        .filter(Boolean);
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

    if (agent === "risk") {
      return response([toolUse("finish", { summary: "Mock risk pass complete." })]);
    }

    if (agent === "clarification") {
      if (step === 0) {
        return response([toolUse("draft_question", {
          ref: "R1",
          question: "Could you clarify: what does complete mean?",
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
  const matches = Array.from(system.matchAll(/<source\s+id="[^"]*">([\s\S]*?)<\/source>/g));
  const match = matches.at(-1);
  return match ? match[1].replace(/<\\\/source/g, "</source") : "";
}

function response(content: Block[]) {
  return {
    content,
    stopReason: "tool_use" as const,
    usage: { input: 0, output: 0 },
  };
}
