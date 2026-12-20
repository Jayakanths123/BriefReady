import fs from "node:fs/promises";
import path from "node:path";
import { PgliteDb } from "../src/db/connection.js";
import { runMigrations } from "../src/db/migrate.js";
import { fileURLToPath } from "node:url";
import { nanoid } from "nanoid";
import { runInitialPipeline } from "../src/agents/pipeline.js";
import { getItems } from "../src/repos/items.js";

type Sample = {
  id: string;
  holdout: boolean;
  labelled: boolean;
  source: string;
  expectedItems: Array<{ statementKeyword: string; status: string; quote: string | null }>;
  expectedMissing: string[];
};

const here = path.dirname(fileURLToPath(import.meta.url));
const samples = JSON.parse(
  await fs.readFile(path.join(here, "samples.json"), "utf8"),
) as Sample[];

const labelled = samples.filter((sample) => sample.labelled);
const db = await PgliteDb.create();
await runMigrations(db);

const results: Array<Record<string, unknown>> = [];
const failures: string[] = [];
for (const sample of labelled) {
  if (!sample.source) continue;
  const requestId = nanoid(10);
  const runId = nanoid(12);
  await db.query("insert into requests(id,title) values($1,$2)", [requestId, sample.id]);
  await db.query(
    "insert into sources(request_id,label,kind,text) values($1,'S1','request',$2)",
    [requestId, sample.source],
  );
  await runInitialPipeline(db, requestId, runId);
  const items = await getItems(db, requestId);
  let quoteValid = true;
  for (const item of items) {
    if (item.status !== "Missing") {
      const source = sample.source;
      if (item.quote && source.slice(item.start_offset ?? -1, item.end_offset ?? -1) !== item.quote) {
        quoteValid = false;
      }
    }
  }
  let statusMatches = 0;
  for (const expected of sample.expectedItems) {
    const found = items.find((item) =>
      item.statement.toLocaleLowerCase().includes(expected.statementKeyword.toLocaleLowerCase()),
    );
    if (found?.status === expected.status) statusMatches += 1;
  }
  const statusAccuracy = sample.expectedItems.length
    ? statusMatches / sample.expectedItems.length
    : null;
  if (!quoteValid) failures.push(`${sample.id}: invalid quote`);
  results.push({
    id: sample.id,
    holdout: sample.holdout,
    quoteValid,
    statusAccuracy,
  });
}

const report = {
  provider: "mock",
  labelledSampleCount: labelled.length,
  unlabelledTemplateCount: samples.length - labelled.length,
  results,
  failures,
};

await fs.mkdir(path.resolve(here, "../../eval"), { recursive: true });
await fs.writeFile(path.resolve(here, "../../eval/results.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
await db.close();
