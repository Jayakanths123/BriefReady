import express, { type NextFunction, type Request, type Response } from "express";
import helmet from "helmet";
import cors from "cors";
import rateLimit from "express-rate-limit";
import pino from "pino";
import type { Db } from "./db/connection.js";
import { config } from "./config.js";
import { nanoid } from "nanoid";
import { runInitialPipeline, runReplyPipeline } from "./agents/pipeline.js";
import { getItems } from "./repos/items.js";
import { getSources } from "./repos/sources.js";
import { detectInjection } from "./domain/injection.js";
import {
  ApproveRequestSchema,
  CreateRequestSchema,
  ReplyRequestSchema,
} from "@briefready/shared";
import { z } from "zod";
import { approveRequest, ApproveError } from "./domain/approve.js";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";

const RequestIdSchema = z.string().regex(/^[A-Za-z0-9_-]{10,64}$/);
const RunIdSchema = z.string().regex(/^[A-Za-z0-9_-]{12,64}$/);
const ItemRefSchema = z.string().regex(/^R[1-9]\d{0,5}$/);
const logger = pino({
  redact: {
    paths: ["req.headers.authorization", "req.headers.cookie"],
    censor: "[REDACTED]",
  },
});

export function createApp(db: Db) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", config.NODE_ENV === "production" ? 1 : false);
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        ...helmet.contentSecurityPolicy.getDefaultDirectives(),
        // The Next.js static export hydrates via inline RSC payload scripts,
        // which a strict script-src 'self' would block.
        "script-src": ["'self'", "'unsafe-inline'"],
      },
    },
  }));
  app.use(cors({
    origin: config.CORS_ORIGIN,
    methods: ["GET", "POST", "DELETE", "PATCH"],
  }));
  app.use(express.json({ limit: "32kb" }));
  app.use(rateLimit({
    windowMs: 60_000,
    limit: 60,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({
      error: { code: "RATE_LIMITED", message: "Too many requests; try again shortly" },
    }),
  }));
  app.use((req, res, next) => {
    const startedAt = Date.now();
    res.on("finish", () => {
      logger.info({
        route: req.route?.path ?? req.path,
        method: req.method,
        requestId: res.locals.requestId,
        runId: res.locals.runId,
        status: res.statusCode,
        durationMs: Date.now() - startedAt,
      }, "HTTP request");
    });
    next();
  });
  app.param("id", (req, res, next, value: string) => {
    const parsed = RequestIdSchema.safeParse(value);
    if (!parsed.success) {
      return res.status(400).json({
        error: { code: "VALIDATION_ERROR", message: "Invalid request id" },
      });
    }
    req.params.id = parsed.data;
    res.locals.requestId = parsed.data;
    return next();
  });
  app.param("runId", (req, res, next, value: string) => {
    const parsed = RunIdSchema.safeParse(value);
    if (!parsed.success) {
      return res.status(400).json({
        error: { code: "VALIDATION_ERROR", message: "Invalid run id" },
      });
    }
    req.params.runId = parsed.data;
    res.locals.runId = parsed.data;
    return next();
  });
  app.param("ref", (req, res, next, value: string) => {
    const parsed = ItemRefSchema.safeParse(value);
    if (!parsed.success) {
      return res.status(400).json({
        error: { code: "VALIDATION_ERROR", message: "Invalid item reference" },
      });
    }
    req.params.ref = parsed.data;
    return next();
  });

  const writeRateLimit = rateLimit({
    windowMs: 60_000,
    limit: 10,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({
      error: { code: "RATE_LIMITED", message: "Too many requests; try again shortly" },
    }),
  });

  app.get("/api/health", async (_req, res) => {
    await db.query("select 1");
    res.json({
      ok: true,
      provider: config.LLM_PROVIDER,
      model: config.LLM_PROVIDER === "rules"
        ? "rules-1.0"
        : config.LLM_MODEL || (config.LLM_PROVIDER === "anthropic"
          ? "claude-sonnet-5-5"
          : config.LLM_PROVIDER === "openai"
            ? "gpt-4.1-mini"
            : config.LLM_PROVIDER === "gemini"
              ? "gemini-3.1-flash-lite"
              : "mock"),
      version: "0.1.0",
    });
  });

  app.get("/api/ready", async (_req, res) => {
    const checks: Record<string, string> = {};
    let ok = true;
    try {
      await db.query("select 1");
      checks.db = "ok";
    } catch {
      checks.db = "unreachable";
      ok = false;
    }
    try {
      const migrations = await db.query<{ t: string | null }>(
        "select to_regclass('agent_runs') as t",
      );
      checks.migrations = migrations.rows[0]?.t ? "applied" : "missing";
      if (!migrations.rows[0]?.t) ok = false;
    } catch {
      checks.migrations = "unknown";
    }
    const providerConfigured = config.LLM_PROVIDER === "rules"
      || config.LLM_PROVIDER === "mock"
      || (config.LLM_PROVIDER === "anthropic" && config.ANTHROPIC_API_KEY.length > 0)
      || (config.LLM_PROVIDER === "openai" && config.OPENAI_API_KEY.length > 0)
      || (config.LLM_PROVIDER === "gemini" && config.GEMINI_API_KEY.length > 0);
    checks.provider = providerConfigured ? "configured" : "rules-fallback";
    res.status(ok ? 200 : 503).json({ ok, checks });
  });

  app.post("/api/requests", writeRateLimit, async (req, res) => {
    const parsedBody = CreateRequestSchema.safeParse(req.body);
    if (!parsedBody.success) {
      return res.status(400).json({
        error: { code: "VALIDATION_ERROR", message: parsedBody.error.issues[0]?.message ?? "Invalid request body" },
      });
    }
    const text = parsedBody.data.text.replace(/[^\t\n\x20-\x7E\u0080-\uFFFF]/g, "").trim();
    if (text.length < 1) {
      return res.status(400).json({
        error: { code: "VALIDATION_ERROR", message: "text must contain at least 1 character" },
      });
    }
    if (text.length > config.MAX_INPUT_CHARS) {
      return res.status(400).json({
        error: { code: "VALIDATION_ERROR", message: "text exceeds the input limit" },
      });
    }
    const title = parsedBody.data.title?.trim() || text.slice(0, 60);

    const id = nanoid(10);
    res.locals.requestId = id;
    await db.tx(async (q) => {
      await q.query(
        "insert into requests(id,title,current_version) values($1,$2,0)",
        [id, title],
      );
      await q.query(
        "insert into sources(request_id,label,kind,text) values($1,'S1','request',$2)",
        [id, text],
      );
    });
    const runId = nanoid(12);
    setImmediate(() => {
      void runInitialPipeline(db, id, runId);
    });
    return res.status(202).json({ requestId: id, sourceLabel: "S1", runId });
  });

  app.get("/api/requests", async (_req, res) => {
    const result = await db.query<{
      id: string;
      title: string;
      current_version: number;
      created_at: string | Date;
    }>("select id,title,current_version,created_at from requests order by created_at desc");
    res.json({
      requests: result.rows.map((row) => ({
        id: row.id,
        title: row.title,
        currentVersion: Number(row.current_version),
        createdAt: new Date(row.created_at).toISOString(),
      })),
    });
  });

  app.get("/api/requests/:id", async (req, res) => {
    const requestResult = await db.query<{
      id: string;
      title: string;
      current_version: number;
      created_at: string | Date;
    }>("select id,title,current_version,created_at from requests where id=$1", [req.params.id]);
    const requestRow = requestResult.rows[0];
    if (!requestRow) {
      return res.status(404).json({ error: { code: "NOT_FOUND", message: "Request not found" } });
    }

    const [sourcesResult, allItems, proposals, questions, versions, runResult] = await Promise.all([
      getSources(db, req.params.id),
      getItems(db, req.params.id),
      db.query<{
        id: number | string;
        request_id: string;
        kind: "change_item" | "add_item" | "conflict" | "repeat";
        ref: string | null;
        payload: Record<string, unknown>;
        source_label: string;
        quote: string;
        start_offset: number;
        end_offset: number;
        rationale: string;
        base_version: number;
        state: "pending" | "approved" | "edited" | "rejected";
        created_by: string;
        created_at: string | Date;
        decided_at: string | Date | null;
      }>("select * from proposals where request_id=$1 order by created_at", [req.params.id]),
      db.query<{
        id: number | string;
        request_id: string;
        ref: string;
        text: string;
        rank: number;
        total: number;
        band: "Low" | "Medium" | "High";
        run_id: string;
        created_at: string | Date;
      }>("select * from questions where request_id=$1 order by rank", [req.params.id]),
      db.query<{
        id: number | string;
        request_id: string;
        version: number;
        markdown: string;
        snapshot: Record<string, unknown>;
        created_at: string | Date;
      }>("select * from brief_versions where request_id=$1 order by version", [req.params.id]),
      db.query(
        "select * from agent_runs where request_id=$1 order by started_at desc limit 1",
        [req.params.id],
      ),
    ]);

    const currentItems = new Map<string, (typeof allItems)[number]>();
    for (const item of allItems) currentItems.set(item.ref, item);
    const orderedCurrentItems = Array.from(currentItems.values()).sort(
      (a, b) => Number(a.ref.slice(1)) - Number(b.ref.slice(1)),
    );
    const mappedItems = orderedCurrentItems.map((item) => ({
      id: item.id,
      requestId: item.request_id,
      ref: item.ref,
      revision: item.revision,
      statement: item.statement,
      category: item.category,
      status: item.status,
      sourceLabel: item.source_label,
      quote: item.quote,
      startOffset: item.start_offset,
      endOffset: item.end_offset,
      evidenceType: item.evidence_type,
      rationale: item.rationale,
      flags: Array.isArray(item.flags) ? item.flags : [],
      related: Array.isArray(item.related) ? item.related : [],
      risk: item.risk,
      reviewState: item.review_state,
      createdBy: item.created_by,
      createdAt: new Date(item.created_at).toISOString(),
    }));

    const activeRunRow = runResult.rows[0] as {
      id: string;
      request_id: string;
      trigger: "initial" | "reply" | "retry";
      state: "running" | "succeeded" | "partial" | "failed";
      fallback_used: boolean;
      started_at: string | Date;
      ended_at: string | Date | null;
      error_code: string | null;
      tool_calls: number;
      input_tokens: number;
      output_tokens: number;
      engine: string | null;
      provider: string | null;
      model: string | null;
      root_cause: unknown;
    } | undefined;
    const activeRun = activeRunRow
      ? {
          id: activeRunRow.id,
          requestId: activeRunRow.request_id,
          trigger: activeRunRow.trigger,
          state: activeRunRow.state,
          fallbackUsed: activeRunRow.fallback_used,
          startedAt: new Date(activeRunRow.started_at).toISOString(),
          endedAt: activeRunRow.ended_at ? new Date(activeRunRow.ended_at).toISOString() : null,
          errorCode: activeRunRow.error_code,
          toolCalls: Number(activeRunRow.tool_calls),
          inputTokens: Number(activeRunRow.input_tokens),
          outputTokens: Number(activeRunRow.output_tokens),
          engine: activeRunRow.engine ?? "ai",
          provider: activeRunRow.provider,
          model: activeRunRow.model,
          rootCause: activeRunRow.root_cause ?? null,
        }
      : null;

    return res.json({
      request: {
        id: requestRow.id,
        title: requestRow.title,
        currentVersion: Number(requestRow.current_version),
        createdAt: new Date(requestRow.created_at).toISOString(),
      },
      sources: sourcesResult.rows.map((source) => ({
        id: source.id,
        requestId: source.request_id,
        label: source.label,
        kind: source.kind,
        text: source.text,
        createdAt: new Date(source.created_at).toISOString(),
      })),
      items: mappedItems,
      proposals: proposals.rows.map((proposal) => ({
        id: proposal.id,
        requestId: proposal.request_id,
        kind: proposal.kind,
        ref: proposal.ref,
        payload: proposal.payload,
        sourceLabel: proposal.source_label,
        quote: proposal.quote,
        startOffset: Number(proposal.start_offset),
        endOffset: Number(proposal.end_offset),
        rationale: proposal.rationale,
        baseVersion: Number(proposal.base_version),
        state: proposal.state,
        createdBy: proposal.created_by,
        createdAt: new Date(proposal.created_at).toISOString(),
        decidedAt: proposal.decided_at ? new Date(proposal.decided_at).toISOString() : null,
      })),
      questions: questions.rows.map((question) => ({
        id: question.id,
        requestId: question.request_id,
        ref: question.ref,
        text: question.text,
        rank: Number(question.rank),
        total: Number(question.total),
        band: question.band,
        runId: question.run_id,
        createdAt: new Date(question.created_at).toISOString(),
      })),
      versions: versions.rows.map((version) => ({
        id: version.id,
        requestId: version.request_id,
        version: Number(version.version),
        markdown: version.markdown,
        snapshot: version.snapshot,
        createdAt: new Date(version.created_at).toISOString(),
      })),
      currentVersion: Number(requestRow.current_version),
      activeRun,
      injectionSuspected: sourcesResult.rows.some((source) => detectInjection(source.text)),
    });
  });

  app.get("/api/runs/:runId", async (req, res) => {
    const runResult = await db.query<{
      id: string;
      request_id: string;
      trigger: "initial" | "reply" | "retry";
      state: "running" | "succeeded" | "partial" | "failed";
      fallback_used: boolean;
      started_at: string | Date;
      ended_at: string | Date | null;
      error_code: string | null;
      tool_calls: number;
      input_tokens: number;
      output_tokens: number;
      engine: string | null;
      provider: string | null;
      model: string | null;
      root_cause: unknown;
    }>(
      "select * from agent_runs where id=$1",
      [req.params.runId],
    );
    const run = runResult.rows[0];
    if (!run) return res.status(404).json({ error: { code: "NOT_FOUND", message: "Run not found" } });
    const steps = await db.query<{
      id: number | string;
      run_id: string;
      seq: number;
      agent: string;
      kind: "model_call" | "tool_call" | "handoff" | "retry";
      tool: string | null;
      args_summary: string | null;
      result_status: "ok" | "error" | "rejected";
      error_code: string | null;
      duration_ms: number;
      input_tokens: number;
      output_tokens: number;
      created_at: string | Date;
    }>(
      "select * from agent_steps where run_id=$1 order by seq",
      [req.params.runId],
    );
    const toolCalls = steps.rows.filter((step) => step.kind === "tool_call").length;
    const inputTokens = steps.rows.reduce((total, step) => total + Number(step.input_tokens), 0);
    const outputTokens = steps.rows.reduce((total, step) => total + Number(step.output_tokens), 0);
    return res.json({
      id: run.id,
      requestId: run.request_id,
      trigger: run.trigger,
      state: run.state,
      fallbackUsed: run.fallback_used,
      startedAt: new Date(run.started_at).toISOString(),
      endedAt: run.ended_at ? new Date(run.ended_at).toISOString() : null,
      errorCode: run.error_code,
      toolCalls,
      inputTokens,
      outputTokens,
      tokens: inputTokens + outputTokens,
      engine: run.engine ?? "ai",
      provider: run.provider,
      model: run.model,
      rootCause: run.root_cause ?? null,
      steps: steps.rows.map((step) => ({
        id: step.id,
        runId: step.run_id,
        seq: Number(step.seq),
        agent: step.agent,
        kind: step.kind,
        tool: step.tool,
        argsSummary: step.args_summary,
        resultStatus: step.result_status,
        errorCode: step.error_code,
        durationMs: Number(step.duration_ms),
        inputTokens: Number(step.input_tokens),
        outputTokens: Number(step.output_tokens),
        createdAt: new Date(step.created_at).toISOString(),
      })),
    });
  });

  app.get("/api/requests/:id/questions", async (req, res) => {
    const request = await db.query("select id from requests where id=$1", [req.params.id]);
    if (!request.rows[0]) {
      return res.status(404).json({ error: { code: "NOT_FOUND", message: "Request not found" } });
    }
    const result = await db.query<{
      id: number;
      request_id: string;
      ref: string;
      text: string;
      rank: number;
      total: number;
      band: "Low" | "Medium" | "High";
      run_id: string;
      created_at: string | Date;
    }>("select * from questions where request_id=$1 order by rank", [req.params.id]);
    const questions = result.rows.map((question) => ({
      id: question.id,
      requestId: question.request_id,
      ref: question.ref,
      text: question.text,
      rank: Number(question.rank),
      total: Number(question.total),
      band: question.band,
      runId: question.run_id,
      createdAt: new Date(question.created_at).toISOString(),
    }));
    return res.json({
      questions,
      copyAllText: questions.map((question) =>
        `${question.rank}. ${question.text}`,
      ).join("\n"),
    });
  });

  app.get("/api/requests/:id/items/:ref/history", async (req, res) => {
    const request = await db.query("select id from requests where id=$1", [req.params.id]);
    if (!request.rows[0]) {
      return res.status(404).json({ error: { code: "NOT_FOUND", message: "Request not found" } });
    }
    const history = await db.query<{
      id: number | string;
      request_id: string;
      ref: string;
      revision: number;
      statement: string;
      category: "functional" | "design" | "schedule" | "commercial" | "technical" | "content" | "acceptance" | "integration" | "other";
      status: "Confirmed" | "Unclear" | "Missing" | "Excluded";
      source_label: string | null;
      quote: string | null;
      start_offset: number | null;
      end_offset: number | null;
      evidence_type: "quote" | "absence";
      rationale: string;
      flags: string[];
      related: string[];
      risk: unknown | null;
      review_state: "pending" | "edited" | "approved" | "rejected";
      created_by: string;
      created_at: string | Date;
    }>(
      "select * from items where request_id=$1 and ref=$2 order by revision",
      [req.params.id, req.params.ref],
    );
    return res.json({
      items: history.rows.map((item) => ({
        id: item.id,
        requestId: item.request_id,
        ref: item.ref,
        revision: Number(item.revision),
        statement: item.statement,
        category: item.category,
        status: item.status,
        sourceLabel: item.source_label,
        quote: item.quote,
        startOffset: item.start_offset,
        endOffset: item.end_offset,
        evidenceType: item.evidence_type,
        rationale: item.rationale,
        flags: Array.isArray(item.flags) ? item.flags : [],
        related: Array.isArray(item.related) ? item.related : [],
        risk: item.risk,
        reviewState: item.review_state,
        createdBy: item.created_by,
        createdAt: new Date(item.created_at).toISOString(),
      })),
    });
  });

  app.post("/api/requests/:id/runs/retry", async (req, res) => {
    const request = await db.query("select id from requests where id=$1", [req.params.id]);
    if (!request.rows[0]) {
      return res.status(404).json({ error: { code: "NOT_FOUND", message: "Request not found" } });
    }
    const active = await db.query(
      "select id from agent_runs where request_id=$1 and state='running'",
      [req.params.id],
    );
    if (active.rows[0]) {
      return res.status(409).json({ error: { code: "RUN_IN_PROGRESS", message: "An analysis is already running" } });
    }
    const previousRun = await db.query<{
      trigger: "initial" | "reply" | "retry";
      state: "running" | "succeeded" | "partial" | "failed";
    }>(
      "select trigger,state from agent_runs where request_id=$1 order by started_at desc limit 1",
      [req.params.id],
    );
    if (!previousRun.rows[0] || !["failed", "partial"].includes(previousRun.rows[0].state)) {
      return res.status(422).json({
        error: { code: "RULE_VIOLATION", message: "Only a failed or partial analysis can be retried" },
      });
    }
    const runId = nanoid(12);
    const replySource = await db.query(
      "select id from sources where request_id=$1 and kind='reply' limit 1",
      [req.params.id],
    );
    setImmediate(() => {
      if (replySource.rows.length > 0) {
        void runReplyPipeline(db, req.params.id, runId, "retry");
      } else {
        void runInitialPipeline(db, req.params.id, runId, "retry");
      }
    });
    return res.status(202).json({ runId });
  });

  app.post("/api/requests/:id/replies", writeRateLimit, async (req, res) => {
    const requestResult = await db.query<{ id: string; current_version: number }>(
      "select id,current_version from requests where id=$1",
      [req.params.id],
    );
    const requestRow = requestResult.rows[0];
    if (!requestRow) {
      return res.status(404).json({ error: { code: "NOT_FOUND", message: "Request not found" } });
    }
    if (Number(requestRow.current_version) < 1) {
      return res.status(409).json({ error: { code: "NO_APPROVED_VERSION", message: "No approved version exists" } });
    }
    const active = await db.query(
      "select id from agent_runs where request_id=$1 and state='running'",
      [req.params.id],
    );
    if (active.rows[0]) {
      return res.status(409).json({ error: { code: "RUN_IN_PROGRESS", message: "An analysis is already running" } });
    }
    const parsedBody = ReplyRequestSchema.safeParse(req.body);
    if (!parsedBody.success) {
      return res.status(400).json({
        error: { code: "VALIDATION_ERROR", message: parsedBody.error.issues[0]?.message ?? "Invalid reply body" },
      });
    }
    const text = parsedBody.data.text.replace(/[^\t\n\x20-\x7E\u0080-\uFFFF]/g, "").trim();
    if (!text) {
      return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "text must contain at least 1 character" } });
    }
    if (text.length > config.MAX_INPUT_CHARS) {
      return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "text exceeds the input limit" } });
    }
    const sources = await db.query<{ label: string }>(
      "select label from sources where request_id=$1 order by created_at",
      [req.params.id],
    );
    const nextNumber = sources.rows.length + 1;
    const sourceLabel = `S${nextNumber}`;
    await db.query(
      "insert into sources(request_id,label,kind,text) values($1,$2,'reply',$3)",
      [req.params.id, sourceLabel, text],
    );
    const runId = nanoid(12);
    const requestId = String(req.params.id);
    setImmediate(() => {
      void runReplyPipeline(db, requestId, runId);
    });
    return res.status(202).json({ sourceLabel, runId });
  });

  app.post("/api/requests/:id/approve", async (req, res) => {
    const request = await db.query("select id from requests where id=$1", [req.params.id]);
    if (!request.rows[0]) {
      return res.status(404).json({ error: { code: "NOT_FOUND", message: "Request not found" } });
    }
    const parsed = ApproveRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: { code: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message ?? "Invalid approval" },
      });
    }
    try {
      const result = await approveRequest(db, req.params.id, parsed.data);
      return res.json({ version: result.version, brief: result.brief });
    } catch (error) {
      if (error instanceof ApproveError) {
        if (error.code === "STALE_BASE_VERSION") {
          return res.status(409).json({ error: { code: "STALE_BASE_VERSION", message: error.message } });
        }
        if (error.code === "ITEM_BLOCKED") {
          return res.status(422).json({ error: { code: "ITEM_BLOCKED", message: error.message } });
        }
        return res.status(422).json({ error: { code: "RULE_VIOLATION", message: error.message } });
      }
      if (error instanceof Error && error.message === "REQUEST_NOT_FOUND") {
        return res.status(404).json({ error: { code: "NOT_FOUND", message: "Request not found" } });
      }
      return res.status(500).json({ error: { code: "INTERNAL", message: "Approval failed" } });
    }
  });

  app.get("/api/requests/:id/brief", async (req, res) => {
    const request = await db.query("select id from requests where id=$1", [req.params.id]);
    if (!request.rows[0]) {
      return res.status(404).json({ error: { code: "NOT_FOUND", message: "Request not found" } });
    }
    const requested = req.query.version ? Number(req.query.version) : null;
    const result = requested === null
      ? await db.query(
          "select * from brief_versions where request_id=$1 order by version desc limit 1",
          [req.params.id],
        )
      : await db.query(
          "select * from brief_versions where request_id=$1 and version=$2",
          [req.params.id, requested],
        );
    const brief = result.rows[0] as
      | { version: number; markdown: string; snapshot: unknown; created_at: string | Date }
      | undefined;
    if (!brief) {
      return res.status(409).json({ error: { code: "NO_APPROVED_VERSION", message: "No approved brief exists" } });
    }
    return res.json({
      version: Number(brief.version),
      markdown: brief.markdown,
      snapshot: brief.snapshot,
      createdAt: new Date(brief.created_at).toISOString(),
    });
  });

  app.delete("/api/requests/:id", async (req, res) => {
    const result = await db.query(
      "delete from requests where id=$1 returning id",
      [req.params.id],
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: { code: "NOT_FOUND", message: "Request not found" } });
    }
    return res.status(204).send();
  });

  app.all("/api/*", (_req, res) => {
    return res.status(404).json({ error: { code: "NOT_FOUND", message: "API route not found" } });
  });

  const here = path.dirname(fileURLToPath(import.meta.url));
  const clientDist = [
    path.resolve(process.cwd(), "client/out"),
    path.resolve(process.cwd(), "client/dist"),
    path.resolve(process.cwd(), "../client/out"),
    path.resolve(process.cwd(), "../client/dist"),
    path.resolve(here, "../../../client/out"),
    path.resolve(here, "../../../client/dist"),
    path.resolve(here, "../../../../client/out"),
    path.resolve(here, "../../../../client/dist"),
  ].find((candidate) => fs.existsSync(candidate)) ?? path.resolve(process.cwd(), "client/out");
  app.use(express.static(clientDist));
  app.get("*", (req, res, next) => {
    if (req.method !== "GET" || req.path.startsWith("/api/")) return next();
    res.sendFile(path.join(clientDist, "index.html"), (error) => {
      if (error) next(error);
    });
  });

  app.use((error: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (
      error instanceof SyntaxError
      && "status" in error
      && error.status === 400
      && "type" in error
      && error.type === "entity.parse.failed"
    ) {
      return res.status(400).json({
        error: { code: "VALIDATION_ERROR", message: "Invalid JSON body" },
      });
    }
    if (typeof error === "object" && error !== null && "type" in error && error.type === "entity.too.large") {
      return res.status(400).json({
        error: { code: "VALIDATION_ERROR", message: "Request body exceeds 32 KB" },
      });
    }
    void next;
    return res.status(500).json({
      error: { code: "INTERNAL", message: "An internal error occurred" },
    });
  });

  return app;
}
