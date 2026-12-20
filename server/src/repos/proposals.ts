import type { Db } from "../db/connection.js";

export async function insertProposal(
  db: Db,
  input: {
    requestId: string;
    kind: "change_item" | "add_item" | "conflict" | "repeat";
    ref: string | null;
    payload: unknown;
    sourceLabel: string;
    quote: string;
    startOffset: number;
    endOffset: number;
    rationale: string;
    baseVersion: number;
  },
) {
  await db.query(
    `insert into proposals(
      request_id,kind,ref,payload,source_label,quote,start_offset,end_offset,
      rationale,base_version,state,created_by
    ) values($1,$2,$3,$4::jsonb,$5,$6,$7,$8,$9,$10,'pending','agent:reply')`,
    [
      input.requestId,
      input.kind,
      input.ref,
      JSON.stringify(input.payload),
      input.sourceLabel,
      input.quote,
      input.startOffset,
      input.endOffset,
      input.rationale,
      input.baseVersion,
    ],
  );
}
