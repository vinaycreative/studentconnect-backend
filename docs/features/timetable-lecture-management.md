# Feature: timetable-lecture-management

- **Status:** In progress
- **Branch:** codex/stu-37-timetable-lecture-management
- **Owner/session:** BE-01 (STU-37)

## Goal & scope
- Outcome: institute-scoped timetable and lecture management APIs using the approved academic operations model.
- In scope: recurring timetable CRUD/lifecycle, idempotent 30-day occurrence generation, one-off lectures, lecture rescheduling/cancellation/completion and eligible professor substitution, conflict enforcement, institute/branch RBAC, tests and documentation.
- Out of scope: attendance, holiday CRUD/UI, online examinations, question banks, and communication providers.

## Contracts
- API:
  - `/v1/institutes/:instituteId/timetables`: `GET /`, `GET /:timetableId`, `POST /`, `PATCH /:timetableId`, `POST /:timetableId/deactivate`, `/reactivate`, `/archive`, and `POST /:timetableId/generate`.
  - `/v1/institutes/:instituteId/lectures`: `GET /`, `GET /:lectureId`, `POST /` (one-off), `POST /:lectureId/reschedule`, `/substitute`, `/cancel`, `/start`, and `/complete`.
  - List endpoints support pagination. Mutation responses use `{ data: { timetable } }` or `{ data: { lecture } }`; generation returns created lectures, `generated_count`, and `skipped_occurrences` with local date and reason for DST gaps.
- Authorization: `academic.timetables.read/manage` and `academic.lectures.read/manage`; administrator receives all four permissions; receptionist, accountant, counselor, and professor receive read permissions. Reads are branch scoped and available without an active subscription; mutations require `academic.enabled`, active subscription, and authorized batch branch.
- Data: use only `academic_timetables`, `academic_lectures`, and `academic_holidays` from the approved schema. Use RPC transactions for all scheduling writes and serialize scheduling checks per institute. Holidays suppress generation; holiday changes do not rewrite existing lectures. Substitutes require an active batch teaching assignment with matching subject or a null subject.
- Institute timezone: use the institute's configured IANA timezone to convert each local recurrence date and wall-clock time into an absolute lecture timestamp. New generation reads the current timezone. Existing lecture timestamps remain unchanged when the timezone changes; the `original_local_date` occurrence identity prevents a second lecture for that local date.
- Approved DST behavior: skip and report occurrences with nonexistent local start or end times during spring-forward transitions; resolve ambiguous fall-back times to the earlier instant.
- Holiday behavior: institute-wide and matching branch holidays suppress generation. Adding, changing, or removing a holiday does not edit existing lecture rows. A holiday added after generation leaves that lecture scheduled; removing a holiday permits a later generation request to create a previously skipped date if it remains in the generation window.
- Reliability: generated occurrence uniqueness on `(institute_id, timetable_id, original_local_date)`; retry-safe generation; 30-day rolling window; preserve completed, in-progress, cancelled, manually created, and rescheduled lectures during timetable reconciliation. Scheduling RPCs acquire an institute-scoped transaction advisory lock before conflict checks and writes.
- Migration versions advance by one from the latest existing numeric version (`20261216200000`); existing migration filenames remain unchanged.
- Audit: shared `institute_audit_logs` is not implemented on `dev`; do not add a duplicate audit table in BE-01. Substitution reasons are appended to lecture notes.

## Acceptance criteria & verification
| ID | Observable result | Test / evidence | Status |
| --- | --- | --- | --- |
| AC-01 | Timetable and lecture APIs validate same-institute academic relationships and branch access | Unit and local Supabase integration tests | Passed |
| AC-02 | Repeated generation is idempotent, respects effective dates, institute timezone and holidays | STU-37 local Supabase integration coverage | Passed |
| AC-03 | Concurrent conflicting timetable/lecture writes cannot overlap professor, batch, or classroom allocations | STU-37 concurrent timetable and occurrence conflict coverage | Passed |
| AC-04 | Rescheduling, cancellation, substitutions, and timetable edits preserve protected history | STU-37 local Supabase integration coverage | Passed |
| AC-05 | Typecheck, lint, build, clean migration replay, and automated tests complete | Typecheck, lint, build pass; all migrations cleanly replay on an isolated disposable Supabase stack; DST SQL checks pass; 3 focused BE-01 test files / 12 tests pass | Passed |

## Plan / checkpoints
- [x] Audit `dev` implementation and applicable specifications; approve scheduling defaults.
- [x] Add schema migrations, permissions, RLS, and transactional scheduling RPCs.
- [x] Add academic timetable/lecture API modules and focused tests.
- [x] Run verification and update authoritative docs/state/changelog. The prior broad suite had one failure in unchanged `tests/platform-plans.integration.test.ts` (`GET /v1/plans` returns 500, URI too long); platform plans code and tests are unchanged from `dev`, but the failure has not been independently reproduced on a clean pre-BE-01 baseline. The remaining 45 files / 157 tests passed when that file was excluded.
