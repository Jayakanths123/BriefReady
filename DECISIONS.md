# Decisions

- The existing workspace contained no usable v0 frontend, so the MVP frontend is implemented as a small Vite React app and migrated to real APIs in later milestones.
- PGlite is the default local database because no database URL is required.
- The active workspace uses a Vite React frontend because no existing v0 frontend was present after removing the prior implementation.
- The evaluation harness runs only labelled samples and leaves unlabelled templates without fabricated metrics.
