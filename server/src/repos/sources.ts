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
