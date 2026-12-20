# BriefReady

BriefReady turns informal client requests into evidence-backed requirements, open questions, and human-approved brief versions.

## What has been completed

### Backend and database

- npm monorepo with strict TypeScript workspaces for `shared`, `server`, and `client`
- PGlite local database with Supabase PostgreSQL support
- Plain-SQL migrations with `app_migrations` tracking
- RLS-enabled core tables, immutable source/brief constraints, and item freeze protection
- Health, request, run, reply, approval, question, history, and brief API routes
- Transactional approval flow with stale-base-version protection and item/proposal revisions

### Domain and evidence rules

- Exact UTF-16 quote locator with normalized matching and occurrence detection
- Status, date, language, risk, brief, and prompt-injection domain functions
- Evidence offsets and Missing-item rationale invariants
- Fixed brief template built only from approved items

### Agents and LLMs

- Reusable agent runtime with Zod tool validation and run-step logging
- Extractor, Validator, Gap Finder, Risk, Clarification, and Reply specialists
- Mock provider and deterministic golden fixture support
- Anthropic and OpenAI provider adapters with timeout and one-retry handling
- Prompt-injection source delimiters and a no-approve tool boundary

### Frontend

- Vite React workspace
- Paste/load sample flow
- Run polling and activity state
- Evidence-ledger and status display
- Approve-all and reply-review controls
- Brief display and copy control

### Verification

- Lint passed
- Strict typecheck passed
- Shared, server, and client builds passed
- 32 Vitest tests passed
- Mock evaluation passed the golden sample quote-validity and status check
- Docker image `briefready:final` built
- Docker `/api/health` returned:

```json
{"ok":true,"provider":"mock","model":"mock","version":"0.1.0"}
```

## Current known gaps

- Live Anthropic/OpenAI behavior is not verified without real credentials.
- Evaluation labels are templates except for the golden sample.
- The frontend is functional but does not yet include every final motion/3D screen from the broader master prompt.

## Run locally

```powershell
npm install
npm run dev
```

The default server is `http://localhost:4000`; the Vite client is `http://localhost:3000`.

With no environment variables, BriefReady uses PGlite and `LLM_PROVIDER=mock`.

## Docker

```powershell
docker compose up --build
```

## Supabase

Set `DB_DRIVER=supabase` and `DATABASE_URL`. The server is the only database client. Supabase RLS is enabled by the migration.

## Scripts

```powershell
npm run dev
npm run build
npm run typecheck
npm run lint
npm run test
npm run migrate
npm run db:migrate
npm run db:reset
npm run seed
npm run dev:mock
npm run eval
```

See `.env.example` for configuration.

## API

See [docs/API.md](docs/API.md).

## Live link

Live deployment URL: _placeholder_

## Screenshot

Workspace screenshot: _placeholder_
