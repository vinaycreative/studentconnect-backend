# Feature: Academic Holidays

- **Status:** Integrated into `dev` (`9a7dee8`)
- **Branch:** `codex/stu-38-academic-holidays`

## Goal & scope
- Outcome: Institute-scoped APIs to manage academic holidays using the existing `academic_holidays` table.
- In scope: Create, paginated list/filter, get, update and delete; institute-wide and branch-wide applicability; RBAC, branch isolation, date validation, transactional writes, tests and documentation.
- Out of scope: New holiday storage, cancellation status/history, notifications, frontend calendar, attendance, and automatic lecture reconciliation.

## Contracts
- API: `POST/GET /v1/institutes/:instituteId/holidays`, `GET/PATCH/DELETE /v1/institutes/:instituteId/holidays/:holidayId`. List supports `branch_id`, inclusive date-overlap filters `from_date`/`to_date`, and `limit`/`offset`; a branch filter also includes institute-wide holidays applicable to it.
- Auth: Reuse `academic.timetables.read/manage`; existing academic reader roles can read and administrator manage. Institute-wide mutations require all-branch access; branch mutations require access to that branch. Institute and branch ownership are enforced in the database RPC.
- Data: Reuse `academic_holidays`; no new table or lifecycle columns. Delete hard-removes only holiday configuration. Date ranges are inclusive and may overlap. `branch_id = null` means institute-wide; otherwise the holiday applies to that branch and all its batches. Creating a branch holiday or reassigning a holiday requires an active target branch. An existing holiday remains editable without reassignment if its branch later becomes inactive.
- BE-01 interaction: CRUD never changes already-generated lectures or attendance. New on-demand generation uses current holidays; removing a holiday can allow a previously skipped occurrence to be generated within the 30-day window.
- Reliability: Authenticated `SECURITY DEFINER` RPC performs each mutation in one transaction; direct table writes remain revoked. API uses strict Zod validation and existing error mapping.

## Acceptance criteria & verification
| ID | Observable result | Test / evidence | Status |
| --- | --- | --- | --- |
| AC-01 | Institute-wide and branch-wide holidays can be managed with tenant and branch isolation | Holiday API local Supabase integration test | Passed |
| AC-02 | Invalid ranges and unauthorized writes are rejected; overlapping ranges are accepted | Holiday schema and API integration tests | Passed |
| AC-03 | Holiday mutations leave generated lectures unchanged; generation reads current holiday rows | Integration assertion confirms scheduled lecture timestamps/status remain unchanged across create/update/delete | Passed |
| AC-04 | Typecheck, lint, build and applicable migration verification succeed | Typecheck/lint/build and local migration application | Passed |
| AC-05 | API and transactional RPC reject creating or reassigning a holiday to an inactive branch | API and authenticated RPC integration assertions | Passed |

## Plan / checkpoints
- [x] Audit approved schema, BE-01 interaction and authorization conventions.
- [x] Implement APIs and transactional database write function.
- [x] Run focused tests and verification; update task state and changelog.

## Verification
- Focused BE-02 tests: 2 files / 5 tests passed. Unit tests: `accepts institute-wide and branch-specific holidays`; `rejects invalid calendar dates, reversed ranges, unknown fields, and empty updates`; `validates overlap filters and paginates list requests`; `maps missing and unauthorized holiday RPC errors`. Integration test: `manages overlapping institute-wide and branch holidays while enforcing tenant access`. Integration assertions cover inactive-branch rejection at API and authenticated RPC layers, cross-tenant access, update/delete, transaction rollback, concurrency and unchanged scheduled lecture state.
- Typecheck, lint and build passed. Migrations `20261216200004` and `20261216200005` applied locally without resetting the database; migration status confirms both are applied. No remote database operation was performed.
- Full suite: 48 files / 162 passed, 1 unrelated failure in `tests/platform-plans.integration.test.ts` (`GET /v1/plans` returned 500, URI too long). No BE-02 test failed.
