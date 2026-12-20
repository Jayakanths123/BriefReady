import type { Db } from "../db/connection.js";

export async function insertSource(
  db: Db,
  requestId: string,
  label: string,
  kind: "request" | "reply",
  text: string,
) {
  await db.query(
    "insert into sources(request_id,label,kind,text) values($1,$2,$3,$4)",
    [requestId, label, kind, text],
  );
}

export async function getSources(db: Db, requestId: string) {
  return db.query<{
    id: number;
    request_id: string;
    label: string;
    kind: "request" | "reply";
    text: string;
    created_at: string | Date;
  }>("select * from sources where request_id=$1 order by created_at", [requestId]);
}
