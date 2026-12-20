import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { PgliteDb } from "../src/db/connection.js";
import { runMigrations } from "../src/db/migrate.js";
import { createApp } from "../src/app.js";

const sample = "Build a modern website quickly. Include product listings, but I do not want online payments. We may need an admin dashboard later. Launch by March.";
let db: PgliteDb;

beforeAll(async () => {
  db = await PgliteDb.create();
  await runMigrations(db);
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
});
