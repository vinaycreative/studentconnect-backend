# BE-07 — Academic Backend Stabilization & Regression Fixes

## Status

Integrated into `dev` at merge commit `2c58988` from `codex/be-07-academic-backend-stabilization`.

## Changes

- Forward migration `20261216200011_be07_attendance_history_integrity.sql` replaces malformed JSON projections in authenticated attendance session listing and student history. The existing attendance schema and RPC authorization remain in place.
- Finalized attendance remains linked to its original effective-dated batch assignment. Batch or enrollment identity cannot change while finalized marks reference the assignment. Date updates are rejected only when they exclude a finalized lecture date or would make the session batch disagree. This permits transfer and completion boundaries after the historical attendance date.
- The public plan catalog uses one nested plan/version/entitlement query instead of expanding identifiers into PostgREST `.in()` URL filters. Active plan, published/effective version, billing interval, currency, and entitlement visibility remain unchanged.
- Supabase types were regenerated from the applied local schema. RPC callers now omit optional default-null arguments where the generated type requires omission.
- Approved timezone/DST documentation is now consistent. BE-05 and Student ID Card integration status and academic pending-decision lists have been corrected.

## Regression Coverage

- `tests/academic-lecture-attendance.integration.test.ts` exercises real authenticated routes for session creation, roster, individual and bulk marking, concurrent updates, atomic rollback, finalize, correction/reopen, filtered and paginated session listing, populated and empty history, batch/subject summaries, event history, tenant isolation, professor assignment rejection, transfer/completion boundaries, invalid retroactive changes, and reception-attendance separation.
- `tests/platform-plans.integration.test.ts` verifies the public catalog remains available with 160 additional active test plans. Cleanup archives only plans created by the test.

## Verification

- Final `dev` test suite: 54 files / 179 tests passed. The three BE-06 attendance smoke checks remain alongside the comprehensive API workflow. BE-06 had 177 tests (176 passed and one failed platform-plan test); BE-07's initial 176-test count reflected consolidating those three smoke checks into one workflow and adding one catalog test before the smoke checks were restored.
- Typecheck, lint, production build, focused migration lint, local migration application, and a clean full migration replay on a separate disposable Supabase project passed.
- `supabase db lint --local` reports existing warnings in unrelated legacy functions and one existing unused variable in the BE-01 lecture routine; the two BE-05 projection errors are resolved.
- No local database reset, remote database operation, push, or merge was performed.
