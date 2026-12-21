# Decisions

- The existing workspace contained no usable v0 frontend, so the MVP frontend is implemented as a small Vite React app and migrated to real APIs in later milestones.
- PGlite is the default local database because no database URL is required.
- The active workspace uses a Vite React frontend because no existing v0 frontend was present after removing the prior implementation.
- The evaluation harness runs only labelled samples and leaves unlabelled templates without fabricated metrics.
- Assumption: preserve existing BriefReady behavior and visual design except where this fix pass explicitly requires changes.
- Assumption: Gemini probes use synthetic prompts only; the supplied dress-shop request is processed only by the explicit Step 4 regression check.
- Assumption: PostgreSQL integration checks may use only the local Compose service or an explicitly configured development database.
- Assumption: provider selection and model names come from runtime configuration or official provider metadata, never guesses.
- Assumption: if no development PostgreSQL service or URL is configured, report that persistence integration as NOT TESTED and do not substitute a production database.
