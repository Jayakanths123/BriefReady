import type { Db } from "../db/connection.js";

export async function replaceQuestions(
  db: Db,
  requestId: string,
  questions: Array<{
    ref: string;
    text: string;
    rank: number;
    total: number;
    band: "Low" | "Medium" | "High";
    runId: string;
  }>,
) {
  await db.query("delete from questions where request_id=$1", [requestId]);
  for (const question of questions) {
    await db.query(
      `insert into questions(request_id,ref,text,rank,total,band,run_id)
       values($1,$2,$3,$4,$5,$6,$7)`,
      [
        requestId,
        question.ref,
        question.text,
        question.rank,
        question.total,
        question.band,
        question.runId,
      ],
    );
  }
}
