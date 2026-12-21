# BriefReady

BriefReady turns client requests into evidence-backed requirements, client questions, and human-approved brief versions. It keeps the original request as source evidence; analysis does not approve items automatically.

The workspace reads saved requests and analysis results from the BriefReady API. Evaluation inspects live API data and does not create synthetic requests or expected-result fixtures.

## Run locally

Requirements: Node.js and npm.

```powershell
npm install
npm run dev
```

Open the client at `http://localhost:3000`. The API listens at `http://localhost:4000`; migrations run automatically when the server starts. With the default settings, the server uses a local PGlite database and the mock LLM provider.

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
| `LLM_PROVIDER` | `mock`, `anthropic`, `openai`, or `gemini` |
| `LLM_MODEL` | Optional model override |
| `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` / `GEMINI_API_KEY` | Server-side provider credentials; never put credentials in the client or commit them |
| `MAX_INPUT_CHARS` | Maximum request/reply length (default `6000`) |

See `.env.example` for timeout, retry, and agent limits.

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start client and API in development |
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
