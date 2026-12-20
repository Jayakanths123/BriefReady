import type { Db } from "../db/connection.js";
import type { Category, Status } from "../../../shared/dist/schemas.js";

export type DbItem = {
  id: number;
  request_id: string;
  ref: string;
  revision: number;
  statement: string;
  category: Category;
  status: Status;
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
};

export async function getNextRef(db: Db, requestId: string): Promise<string> {
  const result = await db.query<{ ref: string }>(
    "select ref from items where request_id=$1 order by cast(substring(ref from 2) as integer) desc limit 1",
    [requestId],
  );
  const next = result.rows[0]
    ? Number(result.rows[0].ref.slice(1)) + 1
    : 1;
  return `R${next}`;
}

export async function insertPendingItem(
  db: Db,
  input: {
    requestId: string;
    ref: string;
    statement: string;
    category: Category;
    status: Status;
    sourceLabel: string;
    quote: string;
    startOffset: number;
    endOffset: number;
    rationale: string;
    flags: string[];
  },
) {
  await db.query(
    `insert into items(
      request_id,ref,statement,category,status,source_label,quote,start_offset,end_offset,
      evidence_type,rationale,flags,related,review_state,created_by
    ) values($1,$2,$3,$4,$5,$6,$7,$8,$9,'quote',$10,$11::jsonb,'[]'::jsonb,'pending','agent:extractor')`,
    [
      input.requestId,
      input.ref,
      input.statement,
      input.category,
      input.status,
      input.sourceLabel,
      input.quote,
      input.startOffset,
      input.endOffset,
      input.rationale,
      JSON.stringify(input.flags),
    ],
  );
}

export async function insertMissingItem(
  db: Db,
  input: {
    requestId: string;
    ref: string;
    statement: string;
    category: Category;
    rationale: string;
  },
) {
  await db.query(
    `insert into items(
      request_id,ref,statement,category,status,source_label,quote,start_offset,end_offset,
      evidence_type,rationale,flags,related,review_state,created_by
    ) values($1,$2,$3,$4,'Missing',null,null,null,null,'absence',$5,'[]'::jsonb,'[]'::jsonb,'pending','agent:gap_finder')`,
    [
      input.requestId,
      input.ref,
      input.statement,
      input.category,
      input.rationale,
    ],
  );
}

export async function getItems(db: Db, requestId: string): Promise<DbItem[]> {
  const result = await db.query<DbItem>(
    `select * from items
     where request_id=$1
     order by cast(substring(ref from 2) as integer), revision`,
    [requestId],
  );
  return result.rows;
}

export async function getItemByRef(db: Db, requestId: string, ref: string): Promise<DbItem | null> {
  const result = await db.query<DbItem>(
    `select * from items
     where request_id=$1 and ref=$2
     order by revision desc
     limit 1`,
    [requestId, ref],
  );
  return result.rows[0] ?? null;
}

export async function updatePendingItem(
  db: Db,
  requestId: string,
  ref: string,
  patch: Partial<{
    status: Status;
    flags: string[];
    risk: unknown;
  }>,
) {
  const item = await getItemByRef(db, requestId, ref);
  if (!item || item.review_state !== "pending") return false;
  if (patch.status !== undefined) {
    await db.query(
      "update items set status=$3 where request_id=$1 and ref=$2 and revision=$4",
      [requestId, ref, patch.status, item.revision],
    );
  }
  if (patch.flags !== undefined) {
    await db.query(
      "update items set flags=$3::jsonb where request_id=$1 and ref=$2 and revision=$4",
      [requestId, ref, JSON.stringify(patch.flags), item.revision],
    );
  }
  if (patch.risk !== undefined) {
    await db.query(
      "update items set risk=$3::jsonb where request_id=$1 and ref=$2 and revision=$4",
      [requestId, ref, JSON.stringify(patch.risk), item.revision],
    );
  }
  return true;
}
