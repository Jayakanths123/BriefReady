import type { Db } from "../db/connection.js";
import type { Item } from "../../../shared/dist/schemas.js";
import { generateBrief } from "./brief.js";
import { PgliteDb } from "../db/connection.js";
import { locateQuote } from "./locator.js";
import { validateItem } from "./statusRules.js";

const pgliteLocks = new Map<string, Promise<void>>();

async function withPgliteLock<T>(key: string, operation: () => Promise<T>): Promise<T> {
  const previous = pgliteLocks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => { release = resolve; });
  pgliteLocks.set(key, previous.then(() => current));
  await previous;
  try {
    return await operation();
  } finally {
    release();
    pgliteLocks.delete(key);
  }
}

export type ApprovalDecision = {
  targetType: "item" | "proposal";
  ref?: string;
  id?: string | number;
  action: "approve" | "edit" | "reject" | "acknowledge";
  edits?: { statement?: string; status?: Item["status"]; category?: Item["category"] };
};

export type ApproveInput = {
  baseVersion: number;
  approveAll: boolean;
  decisions: ApprovalDecision[];
};

export class ApproveError extends Error {
  constructor(
    public readonly code: "STALE_BASE_VERSION" | "ITEM_BLOCKED" | "RULE_VIOLATION",
    message: string,
  ) {
    super(message);
  }
}

export async function approveRequest(
  db: Db,
  requestId: string,
  input: ApproveInput,
): Promise<{ version: number; brief: string }> {
  const operation = () => db.tx(async (q) => {
    const lockSql = db instanceof PgliteDb
      ? "select id,title,current_version from requests where id=$1"
      : "select id,title,current_version from requests where id=$1 for update";
    const locked = await q.query<{
      id: string;
      title: string;
      current_version: number;
    }>(lockSql, [requestId]);
    const request = locked.rows[0];
    if (!request) throw new Error("REQUEST_NOT_FOUND");
    if (input.baseVersion !== Number(request.current_version)) {
      throw new ApproveError("STALE_BASE_VERSION", "The request changed since it was loaded");
    }

    let approvedCount = 0;
    let decisionCount = 0;
    const itemsResult = await q.query<{
      id: number;
      request_id: string;
      ref: string;
      revision: number;
      statement: string;
      category: Item["category"];
      status: Item["status"];
      source_label: string | null;
      quote: string | null;
      start_offset: number | null;
      end_offset: number | null;
      evidence_type: "quote" | "absence";
      rationale: string;
      flags: string[];
      related: string[];
      risk: unknown | null;
      review_state: "pending" | "edited" | "approved" | "rejected";
      created_by: string;
      created_at: string | Date;
    }>("select * from items where request_id=$1 order by cast(substring(ref from 2) as integer)", [requestId]);
    const items = itemsResult.rows.map((item) => ({
      ...item,
      flags: Array.isArray(item.flags) ? item.flags : [],
      related: Array.isArray(item.related) ? item.related : [],
    }));
    const current = new Map(
      items
        .filter((item) => item.review_state === "pending")
        .map((item) => [item.ref, item]),
    );

    if (input.approveAll) {
      for (const item of current.values()) {
        if (item.flags.includes("blocked")) {
          throw new ApproveError("ITEM_BLOCKED", `${item.ref} is blocked and cannot be approved`);
        }
        await q.query(
          "update items set review_state='approved' where request_id=$1 and ref=$2 and review_state='pending'",
          [requestId, item.ref],
        );
        await q.query(
          `insert into decisions(request_id,target_type,target_ref,action,base_version,resulting_version)
           values($1,'item',$2,'approve',$3,null)`,
          [requestId, item.ref, input.baseVersion],
        );
        approvedCount += 1;
        decisionCount += 1;
      }
    }

    for (const decision of input.decisions) {
      if (decision.targetType === "proposal") {
        if (decision.id === undefined) continue;
        const proposalResult = await q.query<{
          id: number;
          kind: "change_item" | "add_item" | "conflict" | "repeat";
          ref: string | null;
          payload: unknown;
          source_label: string;
          quote: string;
          start_offset: number;
          end_offset: number;
          rationale: string;
          base_version: number;
          state: string;
        }>("select * from proposals where id=$1 and request_id=$2", [decision.id, requestId]);
        const proposal = proposalResult.rows[0];
        if (!proposal) continue;
        if (Number(proposal.base_version) !== input.baseVersion) {
          throw new ApproveError("STALE_BASE_VERSION", "The proposal changed since it was loaded");
        }
        if (
          (proposal.kind === "change_item" || proposal.kind === "add_item")
          && (decision.action === "approve" || decision.action === "edit")
        ) {
          if (decision.action === "edit" && !decision.edits) {
            throw new ApproveError("RULE_VIOLATION", "Proposal edits are required");
          }
          let ref = proposal.ref;
          let revision = 1;
          let fallbackStatement = "New requirement";
          let fallbackCategory: Item["category"] = "other";
          if (proposal.kind === "change_item") {
            if (!ref) throw new ApproveError("RULE_VIOLATION", "Changed proposal has no target item");
            const currentItem = await q.query<{
              revision: number;
              category: Item["category"];
              statement: string;
            }>(
              "select revision,category,statement from items where request_id=$1 and ref=$2 order by revision desc limit 1",
              [requestId, ref],
            );
            const before = currentItem.rows[0];
            if (!before) throw new ApproveError("RULE_VIOLATION", "Proposal target no longer exists");
            revision = Number(before.revision) + 1;
            fallbackStatement = before.statement;
            fallbackCategory = before.category;
          } else {
            const next = await q.query<{ ref: string }>(
              "select ref from items where request_id=$1 order by cast(substring(ref from 2) as integer) desc limit 1",
              [requestId],
            );
            ref = `R${next.rows[0] ? Number(next.rows[0].ref.slice(1)) + 1 : 1}`;
          }

          const payload = typeof proposal.payload === "object" && proposal.payload !== null
            ? proposal.payload as {
                after?: {
                  statement?: string;
                  category?: Item["category"];
                  status?: Item["status"];
                  quote?: string;
                };
              }
            : {};
          const after = payload.after ?? {};
          const statement = decision.edits?.statement ?? after.statement ?? fallbackStatement;
          const category = decision.edits?.category ?? after.category ?? fallbackCategory;
          const proposedStatus = decision.edits?.status ?? after.status ?? "Confirmed";
          const sourceResult = await q.query<{ text: string }>(
            "select text from sources where request_id=$1 and label=$2",
            [requestId, proposal.source_label],
          );
          const source = sourceResult.rows[0];
          const location = source ? locateQuote(source.text, after.quote ?? proposal.quote) : null;
          if (!source || !location?.found) {
            throw new ApproveError("RULE_VIOLATION", "Proposal quote does not match its source");
          }
          const candidate: Item = {
            id: proposal.id,
            requestId,
            ref,
            revision,
            statement,
            category,
            status: proposedStatus,
            sourceLabel: proposal.source_label,
            quote: location.exact,
            startOffset: location.start,
            endOffset: location.end,
            evidenceType: "quote",
            rationale: proposal.rationale,
            flags: decision.action === "edit" ? ["edited_by_user"] : [],
            related: [],
            risk: null,
            reviewState: decision.action === "edit" ? "edited" : "approved",
            createdBy: "user",
            createdAt: new Date().toISOString(),
          };
          const validation = validateItem(candidate, [{ label: proposal.source_label, text: source.text }]);
          if (!validation.ok) {
            throw new ApproveError("RULE_VIOLATION", validation.errors.join("; "));
          }
          const finalStatus = validation.forcedStatus ?? candidate.status;
          const flags = Array.from(new Set([...candidate.flags, ...validation.addFlags]));
          if (flags.includes("blocked")) {
            throw new ApproveError("ITEM_BLOCKED", "The proposal cannot be approved while blocked");
          }
          await q.query(
            `insert into items(
              request_id,ref,revision,statement,category,status,source_label,quote,start_offset,end_offset,
              evidence_type,rationale,flags,related,review_state,created_by
            ) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'quote',$11,$12::jsonb,'[]'::jsonb,$13,'user')`,
            [
              requestId,
              ref,
              revision,
              statement,
              category,
              finalStatus,
              proposal.source_label,
              location.exact,
              location.start,
              location.end,
              proposal.rationale,
              JSON.stringify(flags),
              decision.action === "edit" ? "edited" : "approved",
            ],
          );
          await q.query(
            "update proposals set state=$2,decided_at=now() where id=$1",
            [proposal.id, decision.action === "edit" ? "edited" : "approved"],
          );
          approvedCount += 1;
          decisionCount += 1;
        } else if (
          (proposal.kind === "conflict" || proposal.kind === "repeat")
          && decision.action === "acknowledge"
        ) {
          await q.query(
            "update proposals set state='approved',decided_at=now() where id=$1",
            [proposal.id],
          );
          decisionCount += 1;
        } else if (decision.action === "reject") {
          await q.query(
            "update proposals set state='rejected',decided_at=now() where id=$1",
            [proposal.id],
          );
          decisionCount += 1;
        } else {
          throw new ApproveError("RULE_VIOLATION", "This proposal action is not supported");
        }
        await q.query(
          `insert into decisions(request_id,target_type,target_ref,action,base_version,resulting_version)
           values($1,'proposal',$2,$3,$4,$5)`,
          [
            requestId,
            String(proposal.id),
            decision.action,
            input.baseVersion,
            decision.action === "approve" || decision.action === "edit"
              ? input.baseVersion + 1
              : null,
          ],
        );
        continue;
      }
      if (decision.targetType !== "item" || !decision.ref) continue;
      const item = current.get(decision.ref);
      if (!item) continue;
      if (decision.action === "approve") {
        if (item.flags.includes("blocked")) {
          throw new ApproveError("ITEM_BLOCKED", `${item.ref} is blocked and cannot be approved`);
        }
        await q.query(
          "update items set review_state='approved' where request_id=$1 and ref=$2 and review_state='pending'",
          [requestId, item.ref],
        );
        approvedCount += 1;
        decisionCount += 1;
      } else if (decision.action === "reject") {
        await q.query(
          "update items set review_state='rejected' where request_id=$1 and ref=$2 and review_state='pending'",
          [requestId, item.ref],
        );
        decisionCount += 1;
      } else if (decision.action === "edit" && decision.edits) {
        const sourceRows = await q.query<{ label: string; text: string }>(
          "select label,text from sources where request_id=$1",
          [requestId],
        );
        const statement = decision.edits.statement ?? item.statement;
        const status = decision.edits.status ?? item.status;
        const category = decision.edits.category ?? item.category;
        const candidateFlags = item.flags.filter((flag) =>
          !["blocked", "unsupported", "unverified", "reextract_exhausted"].includes(flag),
        );
        const candidate: Item = {
          id: item.id,
          requestId,
          ref: item.ref,
          revision: Number(item.revision),
          statement,
          category,
          status,
          sourceLabel: item.source_label,
          quote: item.quote,
          startOffset: item.start_offset,
          endOffset: item.end_offset,
          evidenceType: item.evidence_type,
          rationale: item.rationale,
          flags: candidateFlags,
          related: item.related,
          risk: item.risk as Item["risk"],
          reviewState: "edited",
          createdBy: "user",
          createdAt: new Date(item.created_at).toISOString(),
        };
        const validation = validateItem(candidate, sourceRows.rows);
        if (!validation.ok) {
          throw new ApproveError("RULE_VIOLATION", validation.errors.join("; "));
        }
        const finalStatus = validation.forcedStatus ?? status;
        const flags = Array.from(new Set([
          ...candidateFlags,
          ...validation.addFlags,
          "edited_by_user",
        ]));
        if (flags.includes("blocked")) {
          throw new ApproveError("ITEM_BLOCKED", `${item.ref} is still blocked after editing`);
        }
        await q.query(
          `update items
           set statement=$3, status=$4, category=$5,
               review_state='edited', created_by='user',
               flags=$6::jsonb
           where request_id=$1 and ref=$2 and review_state='pending'`,
          [requestId, item.ref, statement, finalStatus, category, JSON.stringify(flags)],
        );
        approvedCount += 1;
        decisionCount += 1;
      } else {
        throw new ApproveError("RULE_VIOLATION", "This item action is not supported");
      }
      if (decisionCount > 0) {
        await q.query(
          `insert into decisions(request_id,target_type,target_ref,action,base_version,resulting_version)
           values($1,'item',$2,$3,$4,$5)`,
          [
            requestId,
            item.ref,
            decision.action,
            input.baseVersion,
            decision.action === "approve" || decision.action === "edit"
              ? input.baseVersion + 1
              : null,
          ],
        );
      }
    }

    if (approvedCount === 0) {
      if (decisionCount === 0) {
        throw new ApproveError("RULE_VIOLATION", "nothing to approve");
      }
      const existingBrief = await q.query<{ markdown: string }>(
        "select markdown from brief_versions where request_id=$1 order by version desc limit 1",
        [requestId],
      );
      return {
        version: Number(request.current_version),
        brief: existingBrief.rows[0]?.markdown ?? "",
      };
    }

    const nextVersion = Number(request.current_version) + 1;
    await q.query(
      "update requests set current_version=$2 where id=$1",
      [requestId, nextVersion],
    );

    const allItemsResult = await q.query<typeof itemsResult.rows[number]>(
      "select * from items where request_id=$1 order by cast(substring(ref from 2) as integer)",
      [requestId],
    );
    const allItems = allItemsResult.rows.map((item) => ({
      ...item,
      flags: Array.isArray(item.flags) ? item.flags : [],
      related: Array.isArray(item.related) ? item.related : [],
    }));
    const sourceRows = await q.query<{ label: string }>(
      "select label from sources where request_id=$1 order by created_at",
      [requestId],
    );
    const mapped = allItems.map((item) => ({
      id: item.id,
      requestId: item.request_id,
      ref: item.ref,
      revision: item.revision,
      statement: item.statement,
      category: item.category,
      status: item.status,
      sourceLabel: item.source_label,
      quote: item.quote,
      startOffset: item.start_offset,
      endOffset: item.end_offset,
      evidenceType: item.evidence_type,
      rationale: item.rationale,
      flags: item.flags,
      related: item.related,
      risk: item.risk as Item["risk"],
      reviewState: item.review_state,
      createdBy: item.created_by,
      createdAt: new Date(item.created_at).toISOString(),
    })) as Item[];
    const brief = generateBrief({
      title: request.title,
      version: nextVersion,
      date: new Date(),
      sourceLabels: sourceRows.rows.map((source) => source.label),
      items: mapped,
    });
    await q.query(
      `insert into brief_versions(request_id,version,markdown,snapshot)
       values($1,$2,$3,$4::jsonb)`,
      [requestId, nextVersion, brief, JSON.stringify({ approvedItems: mapped.filter((item) =>
        item.reviewState === "approved" || item.reviewState === "edited",
      ) })],
    );
    return { version: nextVersion, brief };
  });
  if (db instanceof PgliteDb) {
    return withPgliteLock(requestId, operation);
  }
  return operation();
}
