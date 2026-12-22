# BriefReady

BriefReady turns client requests into evidence-backed requirements, client questions, and human-approved brief versions. It keeps the original request as source evidence; analysis does not approve items automatically.

The workspace reads saved requests and analysis results from the BriefReady API. Evaluation inspects live API data and does not create synthetic requests or expected-result fixtures.

##Deployed Link
https://client-vert-six-13.vercel.app

## Run locally

Requirements: Node.js and npm.

```powershell
npm install
npm run dev
```

Open the client at `http://localhost:3000` (Next.js dev server; it proxies `/api` to the API). The API listens at `http://localhost:4000`; migrations run automatically when the server starts. With the default settings, the server uses a file-backed PGlite database in `server/data/pglite` (git-ignored, survives restarts) and falls back to the deterministic rules engine when no provider key is configured. Set `PGLITE_DIR=memory://` for a throwaway in-memory database.

If the AI provider key is missing or every provider fails, the pipeline falls back to the deterministic rules engine automatically; runs are labelled `rules mode (no AI)` in the UI.

For a production-like run:

```powershell
npm run build
npm run start
```

The API then serves the statically exported client (`client/out`) itself on `http://localhost:4000` — no separate client server needed. Deep-link a saved request with `/?request=<id>`.

Health and readiness probes: `GET /api/health` and `GET /api/ready` (checks DB reachability, applied migrations, and provider configuration). The client waits for the API and retries with backoff while it restarts; if it stays unreachable it shows "Can't reach the API" with a Retry button.

To run the production container:

```powershell
docker compose up --build
```

To run the test suite against a real PostgreSQL database:

```powershell
docker compose -f docker-compose.test.yml up -d
$env:TEST_DATABASE_URL = "postgresql://briefready:briefready@localhost:54329/briefready_test"
npm run test:postgres
docker compose -f docker-compose.test.yml down
```

## Environment variables

Copy `.env.example` to `.env` to override defaults. Common settings:

| Variable | Purpose |
| --- | --- |
| `PORT` | API port (default `4000`) |
| `NODE_ENV` | Runtime mode |
| `DB_DRIVER` | `pglite` or `supabase` |
| `PGLITE_DIR` | Persistent local database directory |
| `DATABASE_URL` | PostgreSQL/Supabase connection string when using that driver |
| `CORS_ORIGIN` | Allowed client origin |
| `LLM_PROVIDER` | `mock`, `rules`, `anthropic`, `openai`, or `gemini` |
| `LLM_MODEL` | Optional model override |
| `LLM_TOOL_MODE` | `native` or `json_action` tool calling (default `native`) |
| `LLM_MAX_CONCURRENCY` | Max simultaneous provider calls (Gemini defaults to `1`) |
| `LLM_DAILY_CALL_CAP` | Daily provider call cap (default `500`) |
| `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` / `GEMINI_API_KEY` | Server-side provider credentials; never put credentials in the client or commit them |
| `MAX_INPUT_CHARS` | Maximum request/reply length (default `6000`) |

See `.env.example` for timeout, retry, and agent limits.

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start Next.js client (`:3000`, proxies `/api`) and API (`:4000`) |
| `npm run dev:mock` | Same, with the deterministic mock/rules providers |
| `npm run start` | Serve the built client and API from `:4000` after `npm run build` |
| `npm run build` | Build all workspaces |
| `npm run typecheck` | Type-check all workspaces |
| `npm run lint` | Lint server and client |
| `npm test` | Run server Vitest tests using PGlite |
| `npm run test:postgres` | Run server Vitest tests against `TEST_DATABASE_URL` |
| `npm run migrate` | Apply pending database migrations |
| `npm run eval` | Inspect live backend data without creating requests |
| `npm run db:reset` | Reset the local development database |

## Documentation

- [API](docs/API.md)
- [Changelog](docs/CHANGELOG.md)

## Live link

Live deployment URL: _placeholder_

## Screenshot

Workspace screenshot: _placeholder_
