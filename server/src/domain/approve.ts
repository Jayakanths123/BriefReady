import type { Db } from "../db/connection.js";
import type { Item } from "../../../shared/dist/schemas.js";
import { generateBrief } from "./brief.js";
import { PgliteDb } from "../db/connection.js";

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
    }>("select id,title,current_version from requests where id=$1 for update", [requestId]);
    const request = locked.rows[0];
    if (!request) throw new Error("REQUEST_NOT_FOUND");
    if (input.baseVersion !== Number(request.current_version)) {
      throw new ApproveError("STALE_BASE_VERSION", "The request changed since it was loaded");
    }

    let approvedCount = 0;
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
      }
    }

    for (const decision of input.decisions) {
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
      } else if (decision.action === "reject") {
        await q.query(
          "update items set review_state='rejected' where request_id=$1 and ref=$2 and review_state='pending'",
          [requestId, item.ref],
        );
      } else if (decision.action === "edit" && decision.edits) {
        if (item.flags.includes("blocked") && !decision.edits.status) {
          throw new ApproveError("ITEM_BLOCKED", `${item.ref} is blocked and cannot be approved`);
        }
        const statement = decision.edits.statement ?? item.statement;
        const status = decision.edits.status ?? item.status;
        const category = decision.edits.category ?? item.category;
        const flags = Array.from(new Set([...item.flags, "edited_by_user"]));
        await q.query(
          `update items
           set statement=$3, status=$4, category=$5,
               review_state='edited', created_by='user',
               flags=$6::jsonb
           where request_id=$1 and ref=$2 and review_state='pending'`,
          [requestId, item.ref, statement, status, category, JSON.stringify(flags)],
        );
        approvedCount += 1;
      }
    }

    if (approvedCount === 0) {
      throw new ApproveError("RULE_VIOLATION", "nothing to approve");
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
