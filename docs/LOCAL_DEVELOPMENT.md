# Local development and testing

Requirements: Docker Desktop running, Supabase CLI, Node 22+ and npm dependencies.

- `npm run supabase:start`: start local infrastructure (first run downloads images).
- `npm run supabase:stop`: stop infrastructure while preserving its data.
- `npm run supabase:reset`: recreate the disposable local database from all migrations. Explicitly uses `--local`; extra arguments are rejected.
- `npm run dev`: run Express on the host with local credentials and development mode.
- `COMMUNICATION_WORKER_ENABLED=true npm run worker`: run the separate local communication worker process with local Supabase credentials. Worker processing is disabled by default. COM-BE-02 does not register business handlers; do not enable it against events that need processing until the relevant handler task is implemented.
- `npm run test:unit`: run unit tests without database, Auth, Storage or external provider credentials.
- `npm run test:db:start`: start the separate `studentconnect-backend-integration` Supabase stack on API port 55321 and PostgreSQL port 55322. A new stack gets a guarded clean migration replay and a private database identity marker.
- `npm run test:db:reset`: destructively reset only the dedicated integration stack after validating its project ID, API/database ports and difference from the development stack. This removes integration fixtures, not development data.
- `npm run test:integration`: run integration tests against the isolated stack. Start it first; missing stack/marker fails closed.
- `npm run test:e2e`: run only milestone E2E against the isolated stack.
- `npm test`: run all unit and integration tests sequentially against the isolated stack.
- `npm run test:db:stop`: stop the isolated stack while preserving its volumes and data.

Development keeps its existing `studentconnect-backend` project and ports 54321/54322. The test stack is a separate Supabase CLI project with its own PostgreSQL, Auth, Storage, API and Mailpit services, separate named Docker volumes and non-conflicting ports. Its generated config lives under ignored `.local/integration-supabase`; its migrations are a symlink to the authoritative `supabase/migrations/` directory, so there is no second migration history. Test keys come from that stack's local CLI status and are injected in process memory. No test credentials are copied from development `.env` or committed.

Vitest unit runs require `TEST_MODE=unit`; integration runs require `TEST_MODE=isolated` and verify the dedicated API/database targets plus `private.integration_test_environment` before test modules load. Running Vitest directly without an explicit mode fails during config loading. `localEnv()` remains the development runtime helper and is not used by integration test configuration. Simulated providers use test-only behavior; real Resend, MSG91, Meta, Razorpay and Vercel credentials are blank, payment is disabled and worker processes are off. Auth and Storage requests use the API belonging to the isolated stack.

The first `test:db:start` applies the authoritative migration history and test-only marker seed. To discard integration fixtures and replay migrations, use `npm run test:db:reset`. Do not use `npm run supabase:reset` for integration testing: that command resets the separate development project and still requires explicit confirmation under the repository rules. For manual individual integration files, set `TEST_MODE=isolated`; the config guard independently checks the stack and marker. A command without test mode is rejected before any test client or fixture is initialized.

`npm test` does not reset automatically. For release-grade clean-suite evidence, run `npm run test:db:reset && npm test` only after explicit user confirmation because reset deletes isolated fixtures. The suite was also verified to pass on a repeat without reset after a clean run (149 files / 521 tests); this does not make an arbitrary pre-existing test database clean. Inspect stale fixtures first, and use the guarded reset when a clean baseline is required. Focused integration commands must go through `scripts/integration-test-env.mjs` identity/marker validation; never point tests at the normal development ports.

Existing `.env` remote settings are preserved. Local commands disable `.env` loading and override inherited database credentials. Missing local infrastructure/configuration fails explicitly. Vitest's setup guard runs before test modules and their cleanup hooks.

Remote tests remain a separate explicit write operation, including fixture cleanup: `ALLOW_REMOTE_TEST_CLEANUP=I_ACCEPT_REMOTE_TEST_WRITES npm run test:remote`. This loads the existing remote environment. Never run it without authorization for remote fixture writes. No remote reset command is provided.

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
