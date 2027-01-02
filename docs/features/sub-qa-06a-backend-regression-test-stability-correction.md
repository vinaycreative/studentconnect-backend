# SUB-QA-06A — Backend Regression & Test Stability Correction

- **Status:** PASS for backend test stability. Three full suite runs passed after correction: two clean guarded reset-and-suite runs and one repeat without reset; 149 files / 521 tests, zero failures or skips each.
- **Branch:** `fix/sub-qa-06a-backend-test-stability`
- **Runtime backend changes:** None. Corrections are limited to test expectations, synthetic fixture data, and the focused regression helper/test.
- **Milestone 07:** Still PARTIAL overall; CRM lint and cross-application lifecycle verification remain separate open tasks.

## A. Executive summary

All six failures reported by SUB-QA-06 were investigated. Three files had hard-coded receipt year assertions that no longer matched the database's current UTC issue year. The communication recovery test called a global RPC and included another institute's stale simulated delivery. The expense test omitted a date and then queried only a prior-year range. The professor assignment suite failed once in the prior full run but passed its focused execution and all three full runs after cleanup/correction; no root cause was confirmed and no professor test or runtime code was changed.

The corrected suite passes with one additional UTC year-boundary unit test (149 files / 521 tests). Development database counts and catalog identities still match the available baseline. No reset or writes targeted the normal development database; the two authorized resets were limited to the guarded integration project.

## B. Original failure register

| Original test file / assertion | Expected vs actual | Reproduction and confirmed cause | Correction / final result |
|---|---|---|---|
| `tests/admission-drafts.integration.test.ts:539` receipt prefix | Expected `RCP-2026-`; got `RCP-2027-` | Reproduced on the existing isolated DB. Test hard-coded the previous year. Receipt number uses PostgreSQL `current_date` year, not admission or payment date. | Match `RCP-YYYY-######` to the returned receipt `issued_at` year. Focused suite and all three full runs pass. |
| `tests/student-admissions.integration.test.ts:490` receipt prefix | Expected `RCP-2026-`; got `RCP-2027-` | Same stale-year assertion; no receipt implementation defect. | Same issued-at-derived assertion. Focused suite and all three full runs pass. |
| `tests/student-fee-collections.integration.test.ts:32` receipt prefix | Expected `RCP-2026-`; got `RCP-2027-` (the same file also asserted that prefix after pending-payment confirmation) | Same stale-year assertion; the issue year is the receipt issue date, independent of `payment_date`. | Both assertions use the receipt's issue timestamp and retain six-digit sequence format and receipt-count/uniqueness assertions. Focused suite and all three full runs pass. |
| `tests/communication-deliveries.integration.test.ts:229` stale-lease RPC counts | Expected `{requeued:1, marked_uncertain:1}`; got `{requeued:1, marked_uncertain:2}` | Reproduced on the pre-existing isolated DB. It had one expired `processing` delivery with a started attempt. The fixture created its own institute's two stale rows, then called the unscoped global recovery RPC, which correctly also counted the unrelated stale row. | Call existing `service_recover_stale_deliveries_scoped` with the fixture institute ID, matching the worker's scoped path. Both delivery outcomes remain asserted. Focused suite and all three full runs pass. |
| `tests/institute-expenses.integration.test.ts:35` report count | Expected 2; got 1 | Reproduced. One expense explicitly used `2026-12-11`; the branch expense omitted `expense_date`, defaulted to the database's `2027-01-01`, and was outside the test's `2026-12` report range. | Set an explicit `2026-12-12` fixture date consistently on create/replay/conflicting replay. Report totals, void history and idempotency assertions remain intact. Focused suite and all three full runs pass. |
| `tests/professor-academic-assignments.integration.test.ts:793` subject mapping list | Expected returned professor IDs to contain both main and external professor; the earlier full run returned one mapping | The previous full run failed once. The focused five-test file passed, the corrected six-file focused run passed, and the subsequent clean full suite, no-reset repeat, and second clean full suite all passed. Fixed-owner fixture rows were inspected; no stale subject links remained before cleanup. Root cause was not confirmed. | No code or assertion was weakened and no speculative fix was made. Three full runs plus focused runs pass; no current failure reproduces under supported reset/repeat conditions. Keep this outcome visible as a previously observed, unreproduced intermittent assertion. |

The six original failures therefore comprised five deterministic test/fixture defects and one intermittent professor mapping failure. There was no confirmed application behavior regression.

## C. Receipt year-boundary verification

The authoritative RPC in `supabase/migrations/20261211150000_student_fee_collections_receipts.sql` forms `RCP-` plus `to_char(current_date, 'YYYY')` plus a six-digit per-institute yearly sequence. It takes the next sequence while holding an institute advisory transaction lock. `student_fee_receipts` enforces `(institute_id, receipt_number)` uniqueness and receipt history immutability. `issued_at` defaults to `now()`. In the isolated project, PostgreSQL reports `TimeZone = UTC`; therefore the issue timestamp and `current_date` use the same UTC year. The receipt number follows issuance date, not the payment date.

`tests/helpers/receipt-number.ts` derives a strict `^RCP-YYYY-######$` pattern from `issued_at`. `tests/receipt-number-year.unit.test.ts` verifies 2026-12-31 and 2027-01-01 boundary values and rejects the preceding year. The three integration suites now use that pattern while retaining receipt existence, replay, count and uniqueness checks. This is date-independent and will remain valid at future December/January boundaries without changing production numbering rules.

## D. Test isolation and repeatability

Before reset, the guarded isolated environment verified project `studentconnect-backend-integration`, API `127.0.0.1:55321`, database `127.0.0.1:55322`, and marker `studentconnect-backend-integration-v1`; provider credentials were blank and payment/worker delivery were disabled. Read-only inspection found 445 isolated institutes, six expense rows, and one stale processing delivery with a started attempt. This explains why the old global recovery test could count unrelated stale state. No development database was used for fixtures.

| Run condition | Command | Result |
|---|---|---|
| Existing, non-clean isolated DB before corrections | Guarded focused six-file run | 5 files failed / 1 passed; 5 failed / 7 passed tests. Professor file passed. Receipt, delivery and expense defects reproduced. |
| Existing isolated DB after corrections | Guarded focused six-file run | 6 files passed; 12 passed / 0 failed tests. |
| Clean isolated DB run 1 | `npm run test:db:reset && npm test` | PASS — 149 files / 521 tests; 0 failed / 0 skipped. |
| Repeat after clean run, no reset | `npm test` | PASS — 149 files / 521 tests; 0 failed / 0 skipped. |
| Clean isolated DB run 2 | `npm run test:db:reset && npm test` | PASS — 149 files / 521 tests; 0 failed / 0 skipped. |

The guarded `npm test` runner verifies the isolated DB marker and never resets automatically. A clean reset remains the documented way to establish release-grade clean-suite evidence; the reset is destructive to test fixtures and remains explicitly approval-gated. Repeated full-suite execution after a clean run was verified as supported. The runner does not promise that an arbitrary previously populated test DB is a clean baseline. No extra test framework or database architecture was introduced.

## E. Runtime changes

No backend application source, SQL migration, API contract, commercial configuration or runtime policy changed. Every correction was test-only:

- Receipt year assertions derive year/format from the persisted receipt `issued_at` timestamp; an isolated unit regression covers both sides of the UTC year boundary.
- Communication recovery test uses the existing institute-scoped RPC. Runtime worker already uses that RPC when its claim scope is institute-specific.
- Expense fixture supplies an explicit date inside its asserted report window.
- Professor assignment test remained unchanged because its failure did not reproduce in the focused run or three full runs.

## F. Automated verification

| Command | Result |
|---|---|
| Guarded focused six-file command via `isolatedVitestEnv()` | PASS — 6 files, 12 tests, 0 failed/skipped |
| `npm run test:db:reset && npm test` — run 1 | PASS — 149 files, 521 tests, 0 failed/skipped |
| `npm test` — repeat without reset | PASS — 149 files, 521 tests, 0 failed/skipped |
| `npm run test:db:reset && npm test` — run 2 | PASS — 149 files, 521 tests, 0 failed/skipped |
| `npm run test:unit` | PASS — 71 files, 370 tests, 0 failed/skipped |
| `npm run typecheck` | PASS, exit 0 |
| `npm run lint` | PASS, exit 0 |
| `npm run build` | PASS, exit 0 |

The full suite includes the configured milestone E2E file; it passed in all three full runs. The new year-boundary test accounts for the increase from 148 files / 520 tests to 149 / 521. Existing tests were retained; no suite was skipped or excluded.

## G. Development database preservation

Before this correction, the latest read-only development baseline had catalog codes `growth,professional,starter,trial`; counts were 4 plans, 4 versions, 148 entitlements, 38 features, 2 subscriptions, 2 trial claims, 0 overrides, 16,266 `institute_auth`, 1,017 `platform_auth`, 12,730 institutes, 15,744 branches, 19,342 memberships, 6,391 students, 560 shared files, 0 storage objects and 104 communication credit ledger entries.

After both clean isolated runs and all tests, read-only counts and sorted plan codes were exactly the same. The test runner's guarded target remained the 55321/55322 isolated project. No test command used the normal Supabase target. Existing SUB-QA-05 pre-run fingerprints remain documented there; this task did not recompute those exact hash queries, so no new hash-to-hash equality is claimed. No actual development subscriptions or business records were modified or deleted.

## H. Files changed

**Tests and helper:**

- `tests/helpers/receipt-number.ts` — issue-year-derived receipt pattern.
- `tests/receipt-number-year.unit.test.ts` — December/January UTC boundary regression.
- `tests/admission-drafts.integration.test.ts` — dynamic receipt-year assertion.
- `tests/student-admissions.integration.test.ts` — dynamic receipt-year assertion.
- `tests/student-fee-collections.integration.test.ts` — dynamic receipt-year assertions; receipt count/uniqueness retained.
- `tests/communication-deliveries.integration.test.ts` — institute-scoped recovery RPC.
- `tests/institute-expenses.integration.test.ts` — explicit dates for report-range fixture and idempotency retries.

**Documentation:** `docs/features/sub-qa-06a-backend-regression-test-stability-correction.md`, `docs/LOCAL_DEVELOPMENT.md`, `docs/STATE.md`, and `docs/CHANGELOG.md`.

No generated files or credentials were added. The normal development environment remains preserved.

## I. Final readiness

Backend regression stability is restored under guarded clean and repeated execution: two clean full runs plus one repeat all pass, and focused/unit/typecheck/lint/build checks pass. The professor assignment failure remains root-cause-unconfirmed but did not recur in the focused run or any of the three full-suite runs. Backend full suite is ready to hand off. **SUB-QA-06B — CRM Lint Correction & Final Verification can begin.** Do not start it automatically. CRM lint and SUB-QA-05 shared cross-application verification remain open; Milestone 07 is not marked complete.
