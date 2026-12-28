# COM-QA-01 — Backend Communication Regression & Readiness Audit

- **Status:** PARTIAL — regression and live readiness blockers remain
- **Scope:** Read-only implementation audit and local verification. No feature code, schema, migration, credential or provider setting changed.
- **Checkout:** `features/notification-module` at `9f33068`; includes COM-BE-39 merge `12e4640`. COM-BE-38 has no implementation report or clearly identified commit in this checkout.

## 1. Executive summary

Lint, typecheck, build, the isolated unit suite, and the read-only database catalog regression passed. The complete local test suite failed with 56 failures, and the selected communication integration run failed with 7 failures and 14 skips. Most failures arise from old test fixtures that still expect `/setup` to succeed after activation, while activation-first onboarding now returns `409 INSTITUTE_SETUP_ALREADY_COMPLETED`. Worker tests also consume pre-existing pending outbox rows because their claims are not isolated to test IDs. A focused COM-BE-30 test failed because its expected `fees.installment_reminder_due` event was absent.

External delivery remains intentionally unavailable: eligibility fails closed, the delivery worker is simulated-only, and request/delivery execution does not connect COM-BE-17 reservations, settlement or release. No real Resend send or purchase was attempted. **Backend communication is not ready for cross-application or provider release verification.**

## 2. Communication implementation coverage

The checkout contains communication modules for outbox/worker, member and student notifications, announcements, requests, templates, settings/consent, providers/senders, pricing/accounting/purchases, deliveries, webhooks, domain event consumers and reminders. Worker registration includes current event handlers for invitation, announcement, manual request, provider/payment events, lifecycle, fee, academic, owner and subscription notices. Reminder registration includes fee, exam, enquiry follow-up, assignment and subscription expiry categories.

The COM-BE-01–39 records are incomplete in the repository: COM-BE-16 and 19 are covered by differently named implementation references; there is no `com-be-38` feature report; COM-BE-39 is documented in the changelog and merge commit, not a feature report. This limits acceptance evidence for the full claimed sequence.

## 3. Event integration

Implemented producers and consumers cover selected enquiry/lifecycle, fee, academic/exam, website/purchase and subscription/communication-operation transitions. Where SQL producers use `private.enqueue_shared_outbox_event` in the business transaction, persistence is atomic with that business mutation. Consumer handlers use idempotent event/resource keys and existing notification uniqueness constraints. Recipient resolution checks active records, tenant scope, relevant branch access and personal/category policy; current automatic event handling produces in-app notices.

Known omissions or boundaries:

- Automatic event consumers do not create external-channel delivery requests. External eligibility returns `EXTERNAL_POLICY_PENDING`.
- `auth.member_invitation_issued` has a registered handler but intentionally lacks a producer because the invited member has no `auth_id` at invitation time.
- Subscription payment confirmation is unavailable because there is no subscription payment entity/workflow in this backend; the purchase flow covers communication credit purchases.
- COM-BE-19 through COM-BE-22 domain coverage is selected, not universal. The implementation records and `docs/features/m06-communication-architecture.md` identify omitted transitions and targeting workflows; no extra event types were inferred for this audit.
- COM-BE-30 focused integration failed: the test could not find a due fee reminder outbox event for one expected installment. The assertion is reproducible with `npx vitest run --fileParallelism=false tests/com-be-30-fee-exam-reminders.integration.test.ts -t 'discovers and dispatches default fee reminders'`. Root cause is unresolved; treat this as a reminder integration verification blocker, not proof of a production defect.

## 4. API contracts and access boundaries

The institute CRM, Student Portal and platform route families use distinct authentication middleware. CRM operations are institute-scoped and permission checked. Student announcement, preference and notification operations bind to the student identity and institute membership. Existing platform communication reads use platform auth and explicit platform permissions; adjustment has a separate permission and idempotency contract. Validation uses Zod and bounded pagination in reviewed route modules.

Unit route tests cover unauthenticated rejection for platform communication and student routes. `tests/announcements.integration.test.ts` passed (3/3) in the focused communication run. Broader live integration confirmation is incomplete because the full and focused integration suites encounter stale setup fixtures and skip test bodies. API documentation exists for CRM, Student Portal and platform communication; API documentation presence does not prove every response schema against an authenticated live call.

## 5. Authentication, authorization and tenant isolation

Reviewed service and SQL paths carry `institute_id`, use active recipient/institute checks, enforce role/permission and branch-aware recipient resolution, and protect client access with RLS/service-only RPC grants. The read-only catalog regression passed, confirming the broad catalog assertions for RLS, security-definer search paths and selected grants. Cross-tenant and resource-level authenticated integration checks remain partially unverified because their fixture setup fails before the protected workflows execute.

## 6. Delivery lifecycle and retries

The outbox and delivery queue have separate durable records; worker claims are bounded, use leases/fencing and `SKIP LOCKED`; provider I/O is outside the database operation; attempt history is append-only. Stale started attempts move to `uncertain` instead of blind retry. Retry policy distinguishes temporary, permanent and uncertain outcomes. Provider callbacks are authenticated, normalized, deduplicated and reconciled monotonically.

The worker integration test suite is not isolated from the existing local pending outbox. Its concurrent-claim tests received unrelated event IDs, and handler call counts exceeded expectations. This confirms a **test isolation defect** in the integration suite; it does not establish duplicate production delivery. Fix test claim predicates/cleanup in a separate task and rerun against disposable fixtures.

## 7. Templates, announcements and preferences

System and institute template ownership, version activation, variable validation, preview and provider-scoped approval records are implemented. COM-BE-33 renders authoritative database variables for automatic in-app notices. Provider approval simulation is not remote approval. Announcements use publication-time recipient snapshots and protected lifecycle transitions. Preference enforcement is layered across global channels, categories, category-channel overrides, event/reminder policy, recipient access, personal settings, consent and provider/billing gates. The COM-BE-34 focused integration file passed 3/3; announcement lifecycle integration passed 3/3. Other settings/template integration files skipped or failed during outdated onboarding setup.

## 8. Communication accounting

Pricing, allowance/credit schema, reservation/settlement/release RPCs, purchase reconciliation and platform adjustments exist. Reservation RPCs enforce atomicity/idempotency when called. However, request submission and the delivery worker do not call price resolution and reservation/settlement/release; delivery generation does not persist the required price/reservation snapshots. This is the principal accounting gap and blocks paid external sends. No duplicate charge was produced by this audit; accounting-to-delivery consistency cannot be verified end to end while that path is disconnected.

## 9. Resend readiness

The Resend client requires an explicit API key, uses bounded timeouts, and does not fall back to environment credentials for tenant runtime. The adapter builds an idempotent email request, sanitizes headers, redacts the API key from returned text, and distinguishes provider acceptance from confirmed delivery. Resend webhook handling verifies Svix signatures over the raw body with a timestamp window, validates active provider configuration, persists normalized event identity and uses deduplication. Unit tests cover mocked adapter and webhook behavior.

The delivery worker currently constructs only `SimulatedProviderAdapter` and has `onlySimulated: true`; real eligibility is also fail-closed. No credentials were displayed and no live request was sent. COM-QA-04 live Resend verification remains outstanding.

## 10. Database and migrations

`npx supabase migration list --local` listed the local migration history through `20261228046000`, matching the checked-in latest migration ID. No migration was applied by this audit. `supabase db lint --local` exited successfully with warnings, including unused variables/parameters and a warning that `public.service_get_communication_accounting_reconciliation` is marked `STABLE` while it calls `clock_timestamp()` (migration `20261227090002_com_be_17_accounting_rpcs.sql`, function begins near line 391). This is a low-severity volatility annotation issue to review; lint did not report a COM-BE migration replay failure.

The documented read-only catalog regression ran in a transaction and rolled back: `docker exec -i supabase_db_studentconnect-backend psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/tests/milestone_01_security.sql` → `BEGIN`, `DO`, `ROLLBACK`.

## 11. Verification results

| Command | Result |
|---|---|
| `npm run lint` | Pass |
| `npm run typecheck` | Pass |
| `npm run build` | Pass |
| `npm run test:unit -- --reporter=dot` | Pass, 62 files / 330 tests |
| `npm test` | Fail, 48 failed / 81 passed files; 56 failed / 389 passed / 14 skipped tests (129 files, 78.55s) |
| `npx vitest run --fileParallelism=false tests/*communication*.integration.test.ts tests/com-be-*.integration.test.ts tests/announcements.integration.test.ts tests/member-notifications.integration.test.ts` | Fail, 12 failed / 12 passed files; 7 failed / 35 passed / 14 skipped tests (24 files, 27.37s) |
| Focused COM-BE-30 fee reminder test | Fail, 1 failed / 3 skipped; expected outbox event not found |
| `npx supabase db lint --local` | Exit 0, existing lint warnings described above |
| Read-only catalog regression SQL | Pass; transaction rolled back |

Most full-suite integration failures stop at `POST /v1/institutes/:instituteId/setup` returning `409 INSTITUTE_SETUP_ALREADY_COMPLETED` after activation. The activation-first API behavior is current; tests must stop repeating the old setup operation or use fixtures matching the current onboarding lifecycle. Communication and worker workflows that depend on those setup helpers remain unverified.

## 12. Findings by severity

### High — blocks live external delivery

- **Delivery/accounting integration incomplete.** The queue does not carry authoritative reservations and the worker does not settle or release accounting entries. External delivery remains disabled. Evidence: `src/modules/communication/deliveries/delivery-worker.ts`, `delivery-generation.service.ts`, `src/modules/communication/settings/eligibility.service.ts`, and COM-BE-37 report. Minimal correction: complete an approved transactional reservation lifecycle before any real dispatch is enabled. Blocks COM-QA-04/live provider verification.

### Medium — blocks regression/readiness verification

- **Integration fixture drift.** 56 full-suite failures include repeated stale post-activation `/setup` expectations (`409`); this is a test fixture failure, not evidence that the current endpoint should return 200. Update affected integration helpers to follow activation-first onboarding, then rerun the complete suite.
- **Worker integration fixture contamination.** Concurrent worker tests claim pending events left by other local tests, causing wrong ID sets and repeated handler calls. Isolate test rows by claim criteria or ensure controlled cleanup in a disposable fixture. Blocks dependable worker regression verification.
- **COM-BE-30 reminder integration failure.** Focused test fails when an expected fee reminder outbox event is missing. Investigate candidate-date/timezone selection, reminder occurrence persistence and scheduler/test concurrency. Blocks fee-reminder integration acceptance until reproduced and resolved.
- **COM-BE-38 evidence gap.** The current checkout has no implementation report or identifiable commit for COM-BE-38. Reconcile the milestone ledger and source before claiming COM-BE-01–39 coverage.

### Low — database lint warning

- **Reconciliation RPC volatility annotation.** The `STABLE` function uses `clock_timestamp()`, which lint identifies as volatile. Review whether to mark the function volatile or use a stable timestamp expression in a focused correction. It did not fail lint or the catalog regression.

### Critical

No critical security defect was confirmed by this audit. Full authenticated security coverage remains incomplete because of the fixture failures above.

## 13. Live verification still required

- COM-QA-04 authenticated Resend verification with approved test credentials and sender/domain setup.
- Production delivery remains blocked on accounting settlement/release integration, external consent/legal policy, provider/sender/template approval, credential provisioning, deployment, and webhook operations.
- Authenticated cross-application CRM and Student Portal live E2E was not performed here.

## 14. Deferred Platform Administration

Platform Administration frontend work is deferred to Milestone 07. Existing backend platform inspection APIs were reviewed through COM-PA-01. No platform announcement, notification inbox, delivery mutation or provider-health capability was added or assumed.

## 15. Modified files

- `docs/features/com-qa-01-backend-communication-regression-readiness.md` — this audit.
- `docs/STATE.md` — current audit outcome and blockers.
- `docs/CHANGELOG.md` — audit completion record.

No backend implementation file, frontend repository, migration, remote database or provider configuration was changed. No database reset, real provider send or purchase was performed. Integration tests did create local test fixtures; the tests deactivate their generated institutes where their cleanup hooks run.

## 16. Recommended next task

Fix the stale onboarding integration helpers and isolate worker test claims from unrelated local outbox events. Investigate the focused COM-BE-30 missing-event case, then rerun the full suite. Keep external dispatch disabled until the delivery reservation, settlement and release path is implemented and separately verified.

## Conclusion

**PARTIAL — Non-blocking issues or outstanding verification requirements remain.** The specific live-delivery/accounting gap is a high readiness blocker; integration fixture failures and the COM-BE-38 evidence gap prevent full regression acceptance.
