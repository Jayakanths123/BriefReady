import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Db } from "./connection.js";

export async function runMigrations(db: Db): Promise<string[]> {
  await db.query(`
    create table if not exists app_migrations(
      name text primary key,
      applied_at timestamptz not null default now()
    )
  `);

  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(process.cwd(), "supabase/migrations"),
    path.resolve(here, "../../../supabase/migrations"),
    path.resolve(here, "../../../../supabase/migrations"),
    path.resolve(here, "../../../../../supabase/migrations"),
  ];
  let dir = candidates[0];
  for (const candidate of candidates) {
    try {
      await fs.access(candidate);
      dir = candidate;
      break;
    } catch {
      // Try the next location.
    }
  }
  const files = (await fs.readdir(dir)).filter((name) => name.endsWith(".sql")).sort();
  const applied: string[] = [];

  for (const name of files) {
    const found = await db.query<{ name: string }>(
      "select name from app_migrations where name=$1",
      [name],
    );
    if (found.rows.length > 0) continue;

    const sql = await fs.readFile(path.join(dir, name), "utf8");
    await db.tx(async (q) => {
      await q.query(sql);
      await q.query("insert into app_migrations(name) values ($1)", [name]);
    });
    applied.push(name);
  }
  return applied;
}
