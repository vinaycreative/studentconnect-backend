# Local development and testing

Requirements: Docker Desktop running, Supabase CLI, Node 22+ and npm dependencies.

- `npm run supabase:start`: start local infrastructure (first run downloads images).
- `npm run supabase:stop`: stop infrastructure while preserving its data.
- `npm run supabase:reset`: recreate the disposable local database from all migrations. Explicitly uses `--local`; extra arguments are rejected.
- `npm run dev`: run Express on the host with local credentials and development mode.
- `COMMUNICATION_WORKER_ENABLED=true npm run worker`: run the separate local communication worker process with local Supabase credentials. Worker processing is disabled by default. COM-BE-02 does not register business handlers; do not enable it against events that need processing until the relevant handler task is implemented.
- `npm run test:unit`: run unit tests without Supabase or remote credentials.
- `npm run test:integration`: run local integration tests, including milestone E2E.
- `npm run test:e2e`: run only milestone E2E locally.
- `npm test`: run the complete local suite sequentially.

Development and test processes use separate NODE_ENV values and discover local credentials through `supabase status`; credentials are never committed. Both use the disposable local database: reset clears local development records too. Local JWT signing uses the CLI's HS256 JWT secret, compatible with the application's custom institute/platform tokens and PostgREST.

Existing `.env` remote settings are preserved. Local commands disable `.env` loading and override inherited database credentials. Missing local infrastructure/configuration fails explicitly. Vitest's setup guard runs before test modules and their cleanup hooks. Each local integration test file archives plans it created after the test run, keeping test offers out of the public catalog while preserving referenced subscription history.

Remote tests are an explicit write operation, including fixture cleanup: `ALLOW_REMOTE_TEST_CLEANUP=I_ACCEPT_REMOTE_TEST_WRITES npm run test:remote`. This loads the existing remote environment. Never run it without authorization for remote fixture writes. No remote reset command is provided.

Express is not containerized. Docker runs Supabase infrastructure only.

## Frontend fixtures

After a local reset, run `npm run supabase:seed`. This provisions three isolated owner/institute scenarios: setup pending, active but unsubscribed, and active with an annual academic-enabled subscription. A separate platform operator has MFA and delegated platform permissions, but no superadmin role.

Random passwords, platform TOTP secret and institute IDs are written to `.local/frontend-accounts.json` with mode 0600 in an ignored directory. Read this file locally; never commit, publish, paste into shared documentation or serve it over HTTP. Use the TOTP secret in a local authenticator. The seed process verifies existing accounts on rerun and does not reset the database. To restore modified scenarios, perform the explicitly local reset then seed again. The API runs via `npm run dev` on port 4000.

The fixtures are API-created for institute registration/activation/setup; platform provisioning and plan entitlements use development-only service access. Payment confirmation is synthetic local fixture data. No external email or payment provider is invoked.

Seed reruns smoke-test all four accounts, including platform MFA, institute status, effective subscription status and academic entitlement visibility. Run again after integration tests to confirm manual fixtures remain usable.

For a local institute that needs paid-tier entitlements without a real payment, run:

```sh
npm run local:activate-test-subscription -- <institute-uuid>
```

`scripts/activate-local-test-subscription.mjs` is guarded by `scripts/local-env.mjs` and only uses the loopback Supabase instance reported by `supabase status`; it refuses extra arguments, inactive institutes/owners, and replacing an effective subscription. It creates or reuses a clearly named monthly local test plan, enables active features with a `1000` limit for numeric features, and activates it through the existing service subscription RPC with an explicit `LOCAL-TEST-NO-CHARGE-*` reference. The displayed INR 100 plan price is synthetic; this script does not contact Razorpay or any payment/provider service and does not represent real payment evidence. It is safe to rerun for an already active matching test plan.

The local catalog regression checks (FK indexes, RLS, function search paths, RPC/table grants and guarded future-module fallbacks) run with:

```sh
docker exec -i supabase_db_studentconnect-backend psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/tests/milestone_01_security.sql
```
