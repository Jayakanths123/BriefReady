# BriefReady

BriefReady turns informal client requests into evidence-backed requirements, open questions, and human-approved brief versions.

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
