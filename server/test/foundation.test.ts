import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import type { Db } from "../src/db/connection.js";
import { runMigrations } from "../src/db/migrate.js";
import { createApp } from "../src/app.js";
import { ItemSchema } from "../../shared/dist/schemas.js";
import { createTestDb } from "./db.js";

const sample = "Build a modern website quickly. Include product listings, but I do not want online payments. We may need an admin dashboard later. Launch by March.";
let db: Db;

beforeAll(async () => {
  db = await createTestDb();
  await runMigrations(db);
});

afterAll(async () => {
  await db.close();
});

beforeEach(async () => {
  await db.query("delete from requests");
});

describe("Foundation", () => {
  it("applies migrations on a fresh database", async () => {
    const migration = await db.query<{ name: string }>("select name from app_migrations");
    expect(migration.rows.map((row) => row.name)).toContain("0001_init.sql");

    const table = await db.query<{ tablename: string }>(
      "select tablename from pg_tables where schemaname=current_schema()",
    );
    expect(table.rows.map((row) => row.tablename)).toEqual(
      expect.arrayContaining([
        "requests",
        "sources",
        "items",
        "proposals",
        "brief_versions",
        "decisions",
        "questions",
        "agent_runs",
        "agent_steps",
      ]),
    );
  });

  it("satisfies the golden fixture quote offsets", () => {
    const quotes: Array<[string, number, number]> = [
      ["Build a modern website", 0, 22],
      ["modern", 8, 14],
      ["Include product listings", 32, 56],
      ["I do not want online payments", 62, 91],
      ["We may need an admin dashboard later", 93, 129],
      ["Launch by March", 131, 146],
    ];
    for (const [quote, start, end] of quotes) {
      expect(sample.slice(start, end)).toBe(quote);
    }
  });

  it("rejects UPDATE on sources", async () => {
    await db.query("insert into requests(id,title) values($1,$2)", ["s1", "Source test"]);
    await db.query(
      "insert into sources(request_id,label,kind,text) values($1,'S1','request',$2)",
      ["s1", sample],
    );
    await expect(
      db.query("update sources set text='changed' where request_id=$1", ["s1"]),
    ).rejects.toThrow();
  });

  it("rejects Missing item without a reason in Zod", () => {
    const result = ItemSchema.safeParse({
      id: 1,
      requestId: "r1",
      ref: "R7",
      revision: 1,
      statement: "Acceptance criteria",
      category: "acceptance",
      status: "Missing",
      sourceLabel: null,
      quote: null,
      startOffset: null,
      endOffset: null,
      evidenceType: "absence",
      rationale: "too short",
      flags: [],
      related: [],
      risk: null,
      reviewState: "pending",
      createdBy: "agent:test",
      createdAt: new Date().toISOString(),
    });
    expect(result.success).toBe(false);
  });

  it("rejects Missing item without a reason in the database", async () => {
    await db.query("insert into requests(id,title) values($1,$2)", ["m1", "Missing test"]);
    await expect(
      db.query(
        `insert into items(
          request_id,ref,statement,category,status,evidence_type,rationale,
          review_state,created_by
        ) values($1,'R7','Acceptance criteria','acceptance','Missing','absence','',$2,'agent:test')`,
        ["m1", "pending"],
      ),
    ).rejects.toThrow();
  });

  it("delete route cascades sources", async () => {
    const app = createApp(db);
    const created = await request(app)
      .post("/api/requests")
      .send({ text: sample })
      .expect(202);
    const id = created.body.requestId;
    await request(app).delete(`/api/requests/${id}`).expect(204);
    await request(app).delete(`/api/requests/${id}`).expect(404);
    const sources = await db.query("select * from sources where request_id=$1", [id]);
    expect(sources.rows).toHaveLength(0);
  });

  it("oversized input returns a typed validation error", async () => {
    const app = createApp(db);
    const response = await request(app)
      .post("/api/requests")
      .send({ text: "A".repeat(6001) })
      .expect(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("applies a stricter 10-per-minute limit to request creation", async () => {
    const app = createApp(db);
    const statuses: number[] = [];
    let lastErrorCode = "";
    for (let attempt = 0; attempt < 11; attempt += 1) {
      const response = await request(app).post("/api/requests").send({ text: "" });
      statuses.push(response.status);
      lastErrorCode = response.body.error?.code ?? "";
    }
    expect(statuses.slice(0, 10).every((status) => status === 400)).toBe(true);
    expect(statuses[10]).toBe(429);
    expect(lastErrorCode).toBe("RATE_LIMITED");
  });

  it("enables RLS on every core table", async () => {
    const result = await db.query<{ relname: string; relrowsecurity: boolean }>(
      `select c.relname, c.relrowsecurity
       from pg_class c
       join pg_namespace n on n.oid=c.relnamespace
       where n.nspname='public'
       and c.relkind='r'
       and c.relname in ('requests','sources','items','proposals','brief_versions','decisions','questions','agent_runs','agent_steps')`,
    );
    expect(result.rows.length).toBeGreaterThanOrEqual(9);
    expect(result.rows.every((row) => row.relrowsecurity)).toBe(true);
  });

  it("boots health and reports no key", async () => {
    const app = createApp(db);
    const response = await request(app).get("/api/health").expect(200);
    expect(response.body.ok).toBe(true);
    expect(response.body.provider).toBeDefined();
  });
});
