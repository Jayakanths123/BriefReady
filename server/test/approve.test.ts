import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import type { Db } from "../src/db/connection.js";
import { runMigrations } from "../src/db/migrate.js";
import { createApp } from "../src/app.js";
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

async function waitForRun(app: ReturnType<typeof createApp>, runId: string) {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const run = await request(app).get(`/api/runs/${runId}`).expect(200);
    if (run.body.state !== "running") return run.body;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("Run did not finish");
}

describe("P0 approval gate", () => {
  it("creates Version 1 from approved items and rejects stale approval", async () => {
    const app = createApp(db);
    const created = await request(app)
      .post("/api/requests")
      .send({ text: sample })
      .expect(202);
    await waitForRun(app, created.body.runId);

    const approved = await request(app)
      .post(`/api/requests/${created.body.requestId}/approve`)
      .send({ baseVersion: 0, approveAll: true, decisions: [] })
      .expect(200);
    expect(approved.body.version).toBe(1);
    expect(approved.body.brief).toContain("R1 Build a website");
    expect(approved.body.brief).toContain("R5 Online payments");
    expect(approved.body.brief).toContain("To be confirmed");

    await request(app)
      .post(`/api/requests/${created.body.requestId}/approve`)
      .send({ baseVersion: 0, approveAll: true, decisions: [] })
      .expect(409);

    const brief = await request(app)
      .get(`/api/requests/${created.body.requestId}/brief?version=1`)
      .expect(200);
    expect(brief.body.version).toBe(1);
  });

  it("one of two simultaneous approvals wins", async () => {
    const app = createApp(db);
    const created = await request(app)
      .post("/api/requests")
      .send({ text: sample })
      .expect(202);
    await waitForRun(app, created.body.runId);

    const body = { baseVersion: 0, approveAll: true, decisions: [] };
    const responses = await Promise.all([
      request(app).post(`/api/requests/${created.body.requestId}/approve`).send(body),
      request(app).post(`/api/requests/${created.body.requestId}/approve`).send(body),
    ]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
  });

  it("persists an item rejection without creating a brief version", async () => {
    const app = createApp(db);
    const created = await request(app).post("/api/requests").send({ text: sample }).expect(202);
    await waitForRun(app, created.body.runId);

    const rejected = await request(app)
      .post(`/api/requests/${created.body.requestId}/approve`)
      .send({
        baseVersion: 0,
        approveAll: false,
        decisions: [{ targetType: "item", ref: "R1", action: "reject" }],
      })
      .expect(200);
    expect(rejected.body.version).toBe(0);
    expect(rejected.body.brief).toBe("");

    const snapshot = await request(app).get(`/api/requests/${created.body.requestId}`).expect(200);
    expect(snapshot.body.items.find((item: { ref: string }) => item.ref === "R1").reviewState).toBe("rejected");
    expect(snapshot.body.versions).toHaveLength(0);
  });

  it("allows a reviewed edit to clear a blocked item after revalidation", async () => {
    const app = createApp(db);
    const created = await request(app).post("/api/requests").send({ text: sample }).expect(202);
    await waitForRun(app, created.body.runId);
    await db.query(
      "update items set flags='[\"unsupported\",\"blocked\"]'::jsonb where request_id=$1 and ref='R1'",
      [created.body.requestId],
    );

    await request(app)
      .post(`/api/requests/${created.body.requestId}/approve`)
      .send({
        baseVersion: 0,
        approveAll: false,
        decisions: [{ targetType: "item", ref: "R1", action: "approve" }],
      })
      .expect(422);

    await request(app)
      .post(`/api/requests/${created.body.requestId}/approve`)
      .send({
        baseVersion: 0,
        approveAll: false,
        decisions: [{
          targetType: "item",
          ref: "R1",
          action: "edit",
          edits: { statement: "Build a website", status: "Confirmed", category: "functional" },
        }],
      })
      .expect(200);
    const snapshot = await request(app).get(`/api/requests/${created.body.requestId}`).expect(200);
    const r1 = snapshot.body.items.find((item: { ref: string }) => item.ref === "R1");
    expect(r1.reviewState).toBe("edited");
    expect(r1.flags).not.toContain("blocked");
  });
});
