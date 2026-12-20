# Changelog

## 2026-12-20

- Foundation: PGlite and Supabase drivers, migrations, RLS, health and core schemas.
- Domain: locator, language, dates, status, risk and brief generation.
- LLM: mock provider, Anthropic/OpenAI adapters and retry behavior.
- Agents: runtime, extractor, validator, gap finder, risk and clarification.
- P0: transactional approval and Version 1 briefs.
- Reply: S2 proposals and Version 2 item revisions.
- Frontend: real API paste, ledger, run, approval, reply and brief flow.

## Final verification

- Lint passed.
- Typecheck passed.
- Build passed.
- 32 Vitest tests passed.
- Mock eval run passed the golden quote-validity and status-accuracy check: 1 labelled sample, 19 unlabelled templates.
- Docker image `briefready:final` built successfully.
- Docker runtime `/api/health` returned `{"ok":true,"provider":"mock","model":"mock","version":"0.1.0"}`.
