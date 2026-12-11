# Local Supabase and testing infrastructure

Local Docker-hosted Supabase is the default for host-run Express development and Vitest. Existing remote `.env` remains available for explicitly authorized remote testing. Operational commands and environment behavior are documented in `../LOCAL_DEVELOPMENT.md`.

Verification on 2026-12-04:

- Docker and CLI available; local startup successful.
- All existing migrations applied on startup and replayed successfully by an explicit local reset.
- Complete local suite: 26 files, 95 tests, no skips, 26.21 seconds.
- Typecheck, lint, build and diff whitespace checks passed.
- Remote tests without acknowledgement and reset with extra `--linked` argument both rejected before execution.
- Supplied remote baseline 1088.99 seconds: local suite is approximately 41.5 times faster, saving 1062.78 seconds (97.6%). Excludes first-time image downloads/reset; this is a single-run comparison, not a statistical benchmark.

Development and testing share disposable local database storage; local reset removes development fixtures too. Runtime modes and credential injection are separate, and no credentials are stored in tracked files. Existing tests retain their fixture-scoped cleanup. Remote database was not reset or modified.
