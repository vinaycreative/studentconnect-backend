# SUB-QA-01A — Isolated Integration Test Environment & Database Protection

- **Status:** PARTIAL. The dedicated Supabase test project, migration replay, fail-closed Vitest guard, lifecycle scripts and unit isolation are in place. Focused subscription integrations pass. The full repository suite remains red due existing stale fixtures and unrelated integration failures; Student Portal and website live scenarios are therefore not fully verified.
- **Branch:** `feat/sub-qa-01a-isolated-integration-env`
- **Development DB:** Preserved. No development reset, write, account mutation, fixture creation or storage operation was performed.
- **Payment / real communication:** No payment code or transaction was added. Provider credentials are blank in test configuration; synthetic delivery mode only is enabled.

## A. Executive summary

Testing uses a second Supabase CLI local project, `studentconnect-backend-integration`, because the installed CLI (2.122.0) supports independent workdirs and project IDs. It has separate PostgreSQL, Auth, Storage, Kong/API, and Mailpit containers, separate named volumes and ports 55321/55322/55323/55324/55325/55327. Existing development remains `studentconnect-backend` on 54321/54322 and was left running.

The generated test project configuration is under ignored `.local/integration-supabase`. Its `migrations` path is a symlink to the authoritative `supabase/migrations/`; no second migration history or business data copy exists. A test-only SQL seed inserts a private identity marker after migrations. Vitest and destructive lifecycle scripts verify the project’s API/database ports, compare targets with development, check service keys and require the marker before test modules or cleanup execute.

The environment is ready for future isolated runs. SUB-QA-01 remains PARTIAL because several broader full-suite scenarios fail or stop at stale setup fixtures, and Student Portal / public website lifecycle scenarios were not all verified live.

## B. Environment configuration

| Item | Development | Isolated integration |
|---|---|---|
| Supabase project | `studentconnect-backend` | `studentconnect-backend-integration` |
| API | `http://127.0.0.1:54321` | `http://127.0.0.1:55321` |
| PostgreSQL | `127.0.0.1:54322/postgres` | `127.0.0.1:55322/postgres` |
| Auth and Storage | Development project containers and volumes | Separate test project containers and volumes |
| CLI configuration | `supabase/config.toml` | Generated under ignored `.local/integration-supabase/supabase/config.toml` from the repository config with isolated project ID and ports |
| Migration source | `supabase/migrations/` | Symlink to the same `supabase/migrations/` |
| Keys | Existing development values | Read from dedicated `supabase status`; process-only, not stored in a tracked file |
| External providers | Development settings untouched | Resend, MSG91, Meta, Razorpay and Vercel credentials blank; payment and worker processes disabled; SMTP target is local Mailpit only |

The integration environment does not read development `.env` values. `localEnv()` remains a development runtime helper and is not used to resolve Vitest integration targets.

## C. Developer commands

```sh
# Existing development workflow; unchanged
npm run supabase:start
npm run dev

# Dedicated integration environment
npm run test:db:start
npm run test:db:reset
npm run test:unit
npm run test:integration
npm test
npm run test:e2e
npm run test:db:stop
```

`test:db:start` starts the dedicated project and, on first initialization, safely replays migrations and applies the marker seed. `test:db:reset` intentionally discards only isolated test data and replays migrations. `test:db:stop` preserves test volumes. No separate seed command is needed: catalog bootstrap comes from the canonical migrations; existing integration tests create scenario-specific synthetic fixtures. Direct individual integration runs require `TEST_MODE=isolated`; direct Vitest without an explicit mode fails during config loading.

## D. Safety guard verification

| Scenario | Result |
|---|---|
| Valid dedicated test URL, DB URL, service keys and marker | PASS; direct isolated Vitest suites ran |
| Missing mode / missing configuration | PASS; direct Vitest exited during config loading with actionable setup guidance |
| Development API port selected | PASS; pure guard regression rejects it before test clients load |
| Development PostgreSQL port selected | PASS; pure guard regression rejects it before test clients load |
| API or database matches reported development status | PASS; pure guard regression rejects identical resolved targets |
| Remote/production API target | PASS; pure guard regression rejects non-loopback/non-dedicated target |
| Missing credentials | PASS; pure guard regression rejects incomplete CLI status |
| Missing or wrong database marker | PASS; focused marker regression rejects both |
| Development/provider sentinel variables inherited by shell | PASS; integration safety test observed isolated CLI targets and blank provider credentials |
| Isolated stack unavailable | PASS; Vitest exited before test loading with `Dedicated integration Supabase is unavailable`; no writes attempted |
| Unsafe reset invocation with extra argument | PASS; lifecycle script rejected arguments before dispatching reset |
| Test reset target | PASS; wrapper checks fixed isolated ports/project workdir and development-target inequality before reset; marker verified after reset |

The guard tests use synthetic target objects; no unsafe command was pointed at development. Stopping and restarting the test stack preserved its marker and volumes.

## E. Migration and fixture verification

- `npm run test:db:start` and `npm run test:db:reset` completed clean replay against the isolated project. Local migration status showed parity through `20261230170000`; 196 migration history rows are present.
- The test-only private marker was present after seed execution and after stop/start.
- A clean post-test reset leaves four migration-backed plan identities (`growth`, `professional`, `starter`, `trial`), 26 plan versions, 784 version entitlements and 38 feature definitions. These are test-project historical migration records, not copied development data.
- `platform-plans.integration.test.ts` preserved its 1,100-plan scale coverage. It passed in the focused run and full run. Re-running it with the same fixture data passed (4/4 tests) and the fixture count stayed at 1,100, demonstrating idempotent fixture reuse. These records existed only in the isolated DB; the test DB was reset afterward.
- Existing isolated suites create owner, institute, subscription, override, communication, student, website and storage fixtures as needed. No actual development user or business data was copied.
- Test Auth and Storage containers are separate. The full run used synthetic accounts/files, with cleanup or test-only reset contained in the isolated stack.
- SMTP unit coverage now uses an explicit local sender configuration with a mocked `sendMail`; it requires no SMTP credentials and does not send email.

## F. SUB-QA-01 re-verification

| Area | Status | Evidence / limit |
|---|---|---|
| Trial lifecycle, one-time claim and concurrent activation | PASS for available integration coverage | `platform-subscriptions.integration.test.ts` passed; existing activation/claim tests execute in isolated DB |
| Active paid subscription access, missing subscription, lifecycle and owner/institute scope | PASS for covered scenarios | `platform-subscriptions.integration.test.ts` passed (1 test, 5.7 s) |
| Effective entitlement overrides | PASS for covered scenarios | Platform subscription integration and platform plan tests passed |
| Plan catalog and published version/entitlement immutability | PASS | `platform-plans.integration.test.ts` passed 4/4, including public catalog scale |
| Student, workforce, academic, enquiry/enrollment and communication quota enforcement | PASS for covered scenarios | SUB-BE-05 through SUB-BE-09 focused files passed; concurrency assertions in those suites passed |
| File storage quota | PASS for covered suite scenarios | SUB-BE-10 integration file passed 2/2 |
| Trial communication allowance | PASS for covered suite scenarios | SUB-BE-11 integration file passed 2/2 |
| CRM expired/read-only contract | PASS for covered suite scenarios | SUB-BE-12 integration file passed 1/1 |
| Student Portal full/read-only/denied authenticated endpoint matrix | PARTIAL | Unit contract tests pass; the full suite’s relevant legacy API fixtures fail before access assertions on repeated onboarding setup. No claim of a complete live endpoint matrix. |
| Public website suspension, restoration and preview live matrix | PARTIAL | Website access unit tests pass; applicable legacy website integration fixtures stop at repeated setup and return 409 before those assertions. No DNS changes. |
| Communication accounting and provider integrations | PARTIAL | SUB-BE-09/11 plus reservation and accounting tests passed; full-suite SMS generation and managed delivery acceptance cases still fail. Real provider credentials are blank. |
| Storage upload/metadata behavior | PARTIAL | SUB-BE-10 quota tests pass; broad academic/website upload tests are among stale setup failures. |
| Authorization and tenant isolation | PARTIAL | Passing platform, subscription, quota and institute suites exercise covered tenant cases; not every broad application integration suite passed. |
| `staff_accounts.limit` | NOT ENFORCED | Existing limitation retained: no authoritative usage count, `used: null`, `tracked: false`; no unapproved counting rule added. |

## G. Automated test results

| Command | Result |
|---|---|
| `npm run test:db:start` | PASS; dedicated stack started, migrations and marker initialized |
| `npm run test:db:reset` | PASS; isolated database only; repeated after suite to leave clean |
| Focused command: `TEST_MODE=isolated npx vitest run --fileParallelism=false tests/platform-plans.integration.test.ts tests/platform-subscriptions.integration.test.ts tests/sub-be-05-student-quota.integration.test.ts tests/sub-be-06-workforce-role-quotas.integration.test.ts tests/sub-be-07-academic-resource-quotas.integration.test.ts tests/sub-be-08-enquiry-enrollment-quotas.integration.test.ts tests/sub-be-09-communication-resource-quotas.integration.test.ts tests/sub-be-10-file-storage-quota.integration.test.ts tests/sub-be-11-communication-trial-allowance.integration.test.ts tests/sub-be-12-subscription-expiration-readonly.integration.test.ts` | PASS, 10 files / 19 tests, 15.64 s |
| Repeat catalog scale: `TEST_MODE=isolated npx vitest run tests/platform-plans.integration.test.ts` | PASS, 1 file / 4 tests, 1.98 s; fixture count remained 1,100 |
| `npm run test:unit` | PASS, 70 files / 369 tests, 17.73 s |
| `npm test` | FAIL, 148 files: 101 passed / 47 failed; 520 tests: 450 passed / 53 failed / 17 skipped; 88.33 s |
| `npm run typecheck` | PASS, exit 0 |
| `npm run lint` | PASS, exit 0 |
| `npm run build` | PASS, exit 0 |
| `env -u TEST_MODE npx vitest run tests/platform-plans.integration.test.ts` | EXPECTED REJECTION, exit 1 during config loading; no client or test module initialized |
| Inherited sentinel check: `TEST_MODE=isolated SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_SECRET_KEY=inherited-dev-sentinel RESEND_API_KEY=inherited-provider-sentinel VERCEL_API_TOKEN=inherited-provider-sentinel npx vitest run tests/integration-test-safety.unit.test.ts` | PASS, 1 file / 8 tests; isolated status values replaced sentinels |
| `node scripts/test-db.mjs reset extra` | EXPECTED REJECTION, exit 1 before command dispatch |

The SMTP failure from SUB-QA-01 was a unit environment dependency: the test read the shared environment even though it injected a mocked mail service. It now supplies an explicit safe sender configuration; the test passes in the 369-test unit run without real SMTP credentials.

Full-suite failures remain visible and were not suppressed. Most older institute/student/website fixtures call `/setup` after activation now completes setup atomically; those calls receive the intentional 409 response. Other observed failures include two reminder quota fixture boundary errors, one MSG91 simulated delivery generation assertion, the milestone E2E 403 expectation, and a managed Resend delivery acceptance assertion. These do not invalidate the passing focused SUB-BE suite, but prevent full-suite PASS. No confirmed production backend defect in the approved subscription scope was found and no runtime backend code was changed.

## H. Development database preservation

Read-only baseline before test execution and final after-test comparison:

| Development data | Before | After |
|---|---:|---:|
| Plan identities | 4 | 4 |
| Plan versions | 4 | 4 |
| Plan entitlements | 148 | 148 |
| Feature definitions | 38 | 38 |
| Subscriptions | 2 | 2 |
| Trial claims | 2 | 2 |
| Overrides | 0 | 0 |
| Institute auth rows | 16,266 | 16,266 |
| Platform auth rows | 1,017 | 1,017 |
| Branches | 15,744 | 15,744 |
| Institute memberships | 19,342 | 19,342 |
| Students | 6,391 | 6,391 |
| Storage objects | 0 | 0 |
| Communication credit ledger rows | 104 | 104 |

Canonical plan codes before and after are `growth`, `professional`, `starter`, `trial`. The deterministic digest of plan code/status/version rows was `ac83ca9dba2a8d6b148b33384ced3c4b` at both checks. No development subscription or trial was reset or expired. No development storage object was accessed or removed. Test scale records were confined to the 55322 test database and were removed by its final isolated reset.

## I. Files and documentation

- `scripts/integration-test-env.mjs` — generated isolated Supabase config, target and marker checks, and guarded lifecycle operations.
- `scripts/integration-test-env.d.mts` — TypeScript declarations for the shared JS safety helpers.
- `scripts/test-db.mjs` — guarded start/reset/stop commands.
- `scripts/test-integration.mjs` — isolated test launcher with provider credential scrubbing.
- `vitest.config.mjs`, `tests/helpers/environment-guard.ts`, `package.json` — explicit unit/isolated/remote modes and safe scripts; no integration fallback to `localEnv()`.
- `tests/integration-test-safety.unit.test.ts` — target, marker and inherited credential regressions.
- `tests/communication-email-adapters.unit.test.ts` — deterministic local SMTP config for mocked adapter test.
- `docs/LOCAL_DEVELOPMENT.md`, `docs/AI_RULES.md`, `docs/WORKFLOW.md` — developer commands and mandatory isolated test workflow.
- `docs/features/sub-qa-01a-isolated-integration-test-environment.md`, `docs/STATE.md`, `docs/CHANGELOG.md` — verification report and project status.

No CI configuration directory/workflow exists in this repository, so no CI platform was added or modified. Development `scripts/local.mjs`, local ports and `localEnv()` behavior are unchanged. No production migrations, frontend files or application runtime code were changed.

## J. Remaining blockers

- Full suite has the reported 54 failures. Legacy second-setup calls need their existing test fixtures updated to reflect atomic activation; broad cross-domain test cleanup is outside this task’s focused changes.
- Student Portal and website access lifecycle integration scenarios remain PARTIAL until their test fixtures pass the activation/setup transition and assertions run.
- Two reminder suites have existing exact quota fixture failures (`examinations.limit` and `assignments.limit`); MSG91 simulated generation and managed Resend acceptance also need follow-up.
- `staff_accounts.limit` remains configured but untracked and unenforced until a counting policy is approved.
- Website frontend/CDN stale cache behavior remains SUB-QA-04. SaaS billing, payment, invoicing and payment-based renewal remain deferred. No payment work was introduced.

## K. Final readiness

- **Isolated testing infrastructure:** READY for future development; unit and direct integration entry points are guarded, lifecycle commands are target checked, and migrations replay from the single canonical history.
- **SUB-QA-01 status:** Remains PARTIAL; do not upgrade to PASS while the full suite and Student Portal/website live checks are incomplete.
- **Backend corrective tasks:** No confirmed in-scope subscription runtime defect was established by the focused suites. Test fixture and unrelated integration failures remain as listed above.
- **Next:** SUB-QA-02 — Student Portal API Documentation Synchronization & Subscription Audit can begin. No frontend change is required by this task.
