# SUB-QA-01B — Backend Integration Test Fixture Synchronization & Regression Stabilization

- **Status:** PASS (within backend automated verification scope). All 148 test files / 520 tests pass cleanly with 0 failures and 0 skipped across two back-to-back clean isolated runs. `typecheck`, `lint`, and `build` pass.
- **Environment:** Dedicated isolated Supabase stack `studentconnect-backend-integration` (`127.0.0.1:55321` / `127.0.0.1:55322`). Existing safety guards, database identity marker, credential scrubbing, and symlinked canonical migration source remain intact.
- **Development DB:** Preserved identically across all counts and deterministic digests (`plan_digest`, `subs_digest`, `claims_digest`, `ledger_digest`). Approved four-plan catalog (`growth`, `professional`, `starter`, `trial`) unchanged.
- **Confirmed runtime defect fixed:** 1 (`src/modules/communication/deliveries/delivery-generation.service.ts` — simulated delivery path regression introduced by COM-BE-37/41 keyed-hash check). No database migrations, no production policy changes, no payment work.

## Baseline Reconciliation (53 vs 54)

Fresh baseline run (`npm run test:db:reset && npm test`) matched the SUB-QA-01A command summary:

- **Test Files:** 47 failed | 101 passed (148)
- **Tests:** 53 failed | 450 passed | 17 skipped (520)
- **Error blocks:** 59 (some suites threw additional hook/secondary errors). The 17 skipped tests were all caused by `beforeAll` failures in 6 files — zero tests were skipped via `test.skip` or `test.todo`. Once `beforeAll` failures were fixed, skipped count dropped to 0.

## Failure Resolution Summary

| Group | Root Cause | Classification | Files | Correction | Status |
|---|---|---|---:|---|---|
| 1. Legacy `/setup` 409 | Atomic activation now completes initial setup; redundant `POST /v1/institutes/:id/setup` returns intentional `409 Conflict` | Fixture defect | 33 | Removed redundant `/setup` fixture calls; preserved duplicate-setup `409` assertions | PASS |
| 2. Quota boundary fixtures | Trial defaults (`batches.limit: 1`, `examinations.limit: 1`, `assignments.limit: 5`) or custom plans missing SUB-BE-06/07/08/10 features (`courses.limit`, `enrollments.limit`, `storage.bytes.limit`) | Fixture defect | 8 | Added isolated `platform_subscription_overrides` or missing feature keys in synthetic test plans (`announcements`, `com-be-29`, `com-be-30`, `com-be-31`, `communication-requests`, `com-be-45a`, `milestone-01-e2e`, `student-auth`, `student-profile-integration`) | PASS |
| 3. Simulated delivery generation | `delivery-generation.service.ts` skipped `!r.destination_hash` even when `isSimulated: true`, breaking simulated email (SES/Resend) and SMS (MSG91) delivery tests | Application defect (COM-BE-37/41 regression) | 3 | Allowed `isSimulated: true` to compute keyed HMAC via `contacts()` when `r.destination_hash` is null; kept `!isSimulated` 100% fail-closed (`src/modules/communication/deliveries/delivery-generation.service.ts`). Updated `communication-deliveries` idempotency assertion for `existing` vs `skipped` split (`COM-BE-41`). | PASS |
| 4. Outbox & quiet-hours/template fixtures | COM-BE-20/21 outbox migrations (`academic-materials`, `student-fees-portal`), midnight IST quiet hours (`communication-delivery-claim`, `com-be-45a`), `AUTHORITATIVE_VARS` (`communication-requests`), COM-BE-24 `announcements.available: true` (`student-fees-portal`), `SUB-BE-12` `access_mode: 'denied'` mock (`student-auth`, `student-fees-portal`), trial version bump (`institutes`), self-contained invitation fixture (`member-notifications`) | Fixture defect | 7 | Synchronized fixtures with current approved contracts; dispatched outbox events through existing handlers; disabled `quiet_hours` on timing-sensitive test institutes | PASS |
| 5. Clean-DB `platform_auth` & midnight IST | Fallback `platform_auth` inserts missing `email_verified_at`/`mfa_*` (`chk_platform_auth_active_requirements`) when run on a freshly reset DB; `Date.now() - N min` crossed midnight IST | Fixture defect | 7 | Added required active-account fields to `com-be-27/28/29/32/36` fallback inserts; clamped `institute-attendance` and `student-examinations` same-day timestamps to `istDayStart` | PASS |

## Verification Results

| Command | Result |
|---|---|
| `npm test` (Baseline after reset) | FAIL (exit 1): 47 failed / 101 passed (148 files); 53 failed / 450 passed / 17 skipped (520 tests) |
| `npm run test:db:reset && npm test` (Run #1) | PASS (exit 0): 148 passed (148 files); 520 passed (520 tests); 0 failed; 0 skipped; 177.64 s |
| `npm run test:db:reset && npm test` (Run #2) | PASS (exit 0): 148 passed (148 files); 520 passed (520 tests); 0 failed; 0 skipped; 178.01 s |
| `npm run typecheck` | PASS (exit 0) |
| `npm run lint` | PASS (exit 0, 0 errors, 0 warnings) |
| `npm run build` | PASS (exit 0) |

## Development Database Preservation

All counts and deterministic digests on `supabase_db_studentconnect-backend` (port 54322) matched before and after:

- `plan_codes`: `growth,professional,starter,trial`
- `plan_digest`: `ac83ca9dba2a8d6b148b33384ced3c4b`
- `subs_digest`: `c8f8fe055f4cd6d3f7640cfa1830c73f`
- `claims_digest`: `19e131b01064e3ffdd2bdeef0b9e5926`
- `ledger_digest`: `baaf7662149f9811d6d53628177bed5c`
- Counts: 4 plans, 4 versions, 148 entitlements, 38 features, 2 subscriptions, 2 trial claims, 0 overrides, 16,266 `institute_auth`, 1,017 `platform_auth`, 12,730 `institutes`, 15,744 `branches`, 19,342 `memberships`, 6,391 `students`, 560 `shared_files`, 0 `storage.objects`, 104 `communication_credit_ledger`.

## Remaining Limitations

- `staff_accounts.limit` remains configured but untracked (`used: null, tracked: false`) and unenforced pending approved counting policy.
- Student in-progress examination/upload grace-period policy remains unresolved.
- Separate CRM, Student Portal, and public website frontend/CDN/ISR verification (SUB-QA-02 through SUB-QA-04) remains pending.
- SaaS billing, checkout, payment gateway, invoicing, and Platform Administration remain deferred.
