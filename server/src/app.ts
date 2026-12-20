import express, { type NextFunction, type Request, type Response } from "express";
import helmet from "helmet";
import cors from "cors";
import rateLimit from "express-rate-limit";
import type { Db } from "./db/connection.js";
import { config } from "./config.js";
import { nanoid } from "nanoid";

export function createApp(db: Db) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use(helmet());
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
  }));

  app.get("/api/health", async (_req, res) => {
    await db.query("select 1");
    res.json({
      ok: true,
      provider: config.LLM_PROVIDER,
      model: config.LLM_MODEL || (config.LLM_PROVIDER === "anthropic"
        ? "claude-sonnet-5-5"
        : config.LLM_PROVIDER === "openai"
          ? "gpt-4.1-mini"
          : "mock"),
      version: "0.1.0",
    });
  });

  app.post("/api/requests", async (req, res) => {
    const text = typeof req.body?.text === "string" ? req.body.text : "";
    const title = typeof req.body?.title === "string" && req.body.title.trim()
      ? req.body.title.trim()
      : text.slice(0, 60);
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

    const id = nanoid(10);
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
    return res.status(202).json({ requestId: id, sourceLabel: "S1", runId: "" });
  });

  app.delete("/api/requests/:id", async (req, res) => {
    await db.query("delete from requests where id=$1", [req.params.id]);
    return res.status(204).send();
  });

  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (error instanceof SyntaxError) {
      return res.status(400).json({
        error: { code: "VALIDATION_ERROR", message: "Invalid JSON body" },
      });
    }
    return res.status(500).json({
      error: { code: "INTERNAL", message: "An internal error occurred" },
    });
  });

  return app;
}
