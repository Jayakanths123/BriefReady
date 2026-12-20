import type { Db } from "../db/connection.js";

export async function createRequest(db: Db, id: string, title: string) {
  await db.query(
    "insert into requests(id,title,current_version) values($1,$2,0)",
    [id, title],
  );
}

export async function getRequest(db: Db, id: string) {
  const result = await db.query<{
    id: string;
    title: string;
    current_version: number;
    created_at: string | Date;
  }>("select id,title,current_version,created_at from requests where id=$1", [id]);
  return result.rows[0] ?? null;
}

export async function listRequests(db: Db) {
  return db.query<{
    id: string;
    title: string;
    current_version: number;
    created_at: string | Date;
  }>("select id,title,current_version,created_at from requests order by created_at desc");
}
