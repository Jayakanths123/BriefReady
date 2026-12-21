import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { PgliteDb } from "../src/db/connection.js";

const dirs: string[] = [];

afterAll(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("file-backed PGlite persistence", () => {
  it("keeps rows across close and reopen of the same directory", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "briefready-pglite-"));
    dirs.push(dir);

    const first = await PgliteDb.create(dir);
    await first.query("create table if not exists persistence_probe(id text primary key, note text)");
    await first.query("insert into persistence_probe(id,note) values('a','hello')");
    await first.close();

    const second = await PgliteDb.create(dir);
    const result = await second.query<{ note: string }>(
      "select note from persistence_probe where id='a'",
    );
    expect(result.rows[0]?.note).toBe("hello");
    await second.close();
  }, 30000);
});
