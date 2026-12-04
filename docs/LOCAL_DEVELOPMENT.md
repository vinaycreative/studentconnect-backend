# Local development and testing

Requirements: Docker Desktop running, Supabase CLI, Node 22+ and npm dependencies.

- `npm run supabase:start`: start local infrastructure (first run downloads images).
- `npm run supabase:stop`: stop infrastructure while preserving its data.
- `npm run supabase:reset`: recreate the disposable local database from all migrations. Explicitly uses `--local`; extra arguments are rejected.
- `npm run dev`: run Express on the host with local credentials and development mode.
- `npm run test:unit`: run unit tests without Supabase or remote credentials.
- `npm run test:integration`: run local integration tests, including milestone E2E.
- `npm run test:e2e`: run only milestone E2E locally.
- `npm test`: run the complete local suite sequentially.

Development and test processes use separate NODE_ENV values and discover local credentials through `supabase status`; credentials are never committed. Both use the disposable local database: reset clears local development records too. Local JWT signing uses the CLI's HS256 JWT secret, compatible with the application's custom institute/platform tokens and PostgREST.

Existing `.env` remote settings are preserved. Local commands disable `.env` loading and override inherited database credentials. Missing local infrastructure/configuration fails explicitly. Vitest's setup guard runs before test modules and their cleanup hooks.

Remote tests are an explicit write operation, including fixture cleanup: `ALLOW_REMOTE_TEST_CLEANUP=I_ACCEPT_REMOTE_TEST_WRITES npm run test:remote`. This loads the existing remote environment. Never run it without authorization for remote fixture writes. No remote reset command is provided.

Express is not containerized. Docker runs Supabase infrastructure only.
