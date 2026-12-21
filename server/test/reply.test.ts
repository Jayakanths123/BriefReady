import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import type { Db } from "../src/db/connection.js";
import { runMigrations } from "../src/db/migrate.js";
import { createApp } from "../src/app.js";
import { createTestDb } from "./db.js";

const sample = "Build a modern website quickly. Include product listings, but I do not want online payments. We may need an admin dashboard later. Launch by March.";
const reply = "We definitely need an admin dashboard for managing products. The launch date is March 15, 2027.";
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
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const run = await request(app).get(`/api/runs/${runId}`).expect(200);
    if (run.body.state !== "running") return run.body;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("Run did not finish");
}

describe("Reply loop and Version 2", () => {
  it("creates proposals without changing V1 or S1, then creates V2", async () => {
    const app = createApp(db);
    const created = await request(app).post("/api/requests").send({ text: sample }).expect(202);
    await waitForRun(app, created.body.runId);
    await request(app)
      .post(`/api/requests/${created.body.requestId}/approve`)
      .send({ baseVersion: 0, approveAll: true, decisions: [] })
      .expect(200);

    const beforeV1 = await request(app)
      .get(`/api/requests/${created.body.requestId}/brief?version=1`)
      .expect(200);
    const beforeS1 = await db.query(
      "select text from sources where request_id=$1 and label='S1'",
      [created.body.requestId],
    );

    const replied = await request(app)
      .post(`/api/requests/${created.body.requestId}/replies`)
      .send({ text: reply })
      .expect(202);
    await waitForRun(app, replied.body.runId);

    const snapshot = await request(app)
      .get(`/api/requests/${created.body.requestId}`)
      .expect(200);
    const proposals = snapshot.body.proposals as Array<{ id: number; kind: string; ref: string }>;
    expect(proposals.map((proposal) => proposal.ref).sort()).toEqual(["R3", "R6"]);

    const approved = await request(app)
      .post(`/api/requests/${created.body.requestId}/approve`)
      .send({
        baseVersion: 1,
        approveAll: false,
        decisions: proposals.map((proposal) => ({
          targetType: "proposal",
          id: proposal.id,
          action: "approve",
        })),
      });
    expect(approved.status).toBe(200);
    expect(approved.body.version).toBe(2);

    const afterV1 = await request(app)
      .get(`/api/requests/${created.body.requestId}/brief?version=1`)
      .expect(200);
    expect(afterV1.body.markdown).toBe(beforeV1.body.markdown);
    const afterS1 = await db.query(
      "select text from sources where request_id=$1 and label='S1'",
      [created.body.requestId],
    );
    expect(afterS1.rows[0]).toEqual(beforeS1.rows[0]);

    const r6History = await request(app)
      .get(`/api/requests/${created.body.requestId}/items/R6/history`)
      .expect(200);
    expect(r6History.body.items.length).toBeGreaterThanOrEqual(2);
  });

  it("supports editing a pending change proposal before it enters the new version", async () => {
    const app = createApp(db);
    const created = await request(app).post("/api/requests").send({ text: sample }).expect(202);
    await waitForRun(app, created.body.runId);
    await request(app)
      .post(`/api/requests/${created.body.requestId}/approve`)
      .send({ baseVersion: 0, approveAll: true, decisions: [] })
      .expect(200);
    const replied = await request(app)
      .post(`/api/requests/${created.body.requestId}/replies`)
      .send({ text: reply })
      .expect(202);
    await waitForRun(app, replied.body.runId);

    const snapshot = await request(app).get(`/api/requests/${created.body.requestId}`).expect(200);
    const proposal = (snapshot.body.proposals as Array<{
      id: number;
      ref: string;
      state: string;
    }>).find((candidate) => candidate.ref === "R6");
    expect(proposal).toBeDefined();
    await request(app)
      .post(`/api/requests/${created.body.requestId}/approve`)
      .send({
        baseVersion: 1,
        approveAll: false,
        decisions: [{
          targetType: "proposal",
          id: proposal?.id,
          action: "edit",
          edits: { statement: "Dashboard for product management", status: "Confirmed", category: "functional" },
        }],
      })
      .expect(200);

    const history = await request(app)
      .get(`/api/requests/${created.body.requestId}/items/R6/history`)
      .expect(200);
    expect(history.body.items.at(-1)).toMatchObject({
      statement: "Dashboard for product management",
      reviewState: "edited",
      revision: 2,
    });
  });
});
