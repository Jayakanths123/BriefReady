# Changelog

## 2026-12-21

- Connected the workspace to the API for saved requests, source evidence, ledger items, agent runs, reply proposals, history, and approved brief versions.
- Removed the synthetic sample request and sample evaluation dataset. Evaluation now reads existing records from the live backend and does not create requests.
- Added proposal editing and rejection-only review handling, improved reply proposal detection, and derived agent run metrics from recorded steps.
- Tightened request and reply validation, added route-level write limits, and retained request-text-free structured HTTP logs.
- Added an isolated PostgreSQL test harness, a local test-only Compose service, and a CI PostgreSQL service. The default `npm test` path continues to use PGlite.
- Added a server-side Gemini Interactions API adapter with function calling, bounded request timeouts, and a configurable model.
- Updated the root README with local setup, environment variables, scripts, and deployment placeholders.

## Verification

Commands run successfully:

```powershell
npm run typecheck
npm run lint
npm run build
npm test
npm run eval
Invoke-WebRequest http://127.0.0.1:4000/api/health
Invoke-WebRequest http://127.0.0.1:4173/api/requests
git --no-pager diff --check
```

`npm test` passed: 7 test files, 38 tests. Vitest is configured with one worker so PGlite setup remains within the hook timeout. The test database is PGlite; this is not evidence of a separate PostgreSQL server test run. Health returned `{"ok":true,"provider":"gemini","model":"gemini-helium","version":"0.1.0"}` and the client API proxy returned HTTP 200 with `{"requests":[]}`. Live evaluation found 0 requests and 0 items and reported no failures. The BriefReady Gemini adapter completed a minimal request using the documented `gemini-helium` Interactions model (50 tokens), without sending client request text. The local Gemini credential is stored only in the ignored `.env` file.

The PostgreSQL test path is configured as `npm run test:postgres` and CI runs it against PostgreSQL 16. It could not be run in this environment: the Docker CLI is installed, but the Docker engine is unavailable, and no local `psql` installation or PostgreSQL service was found.
