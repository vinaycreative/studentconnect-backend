# Milestone 02 — BE-04: Student Batch Allocation

**Task:** STU-31
**Status:** Implemented locally

## Contract

- `POST /v1/institutes/:instituteId/enrollments/:enrollmentId/batch-assignments` assigns or reassigns an enrollment.
- `POST /v1/institutes/:instituteId/enrollments/:enrollmentId/batch-transfers` is the transfer alias; `branch_id` performs an atomic branch transfer.
- `PATCH /v1/institutes/:instituteId/enrollments/:enrollmentId/status` changes `active`, `on_hold`, `completed`, or `cancelled` lifecycle state.
- `GET /v1/institutes/:instituteId/batches/:batchId/students` lists effective batch participants with deterministic pagination and student/enrollment summaries.
- Existing enrollment detail responses retain all historical batch assignments.

## Resolved decisions

Assignment periods are inclusive. Current membership is `start_date <= as_of` and `end_date` null or `>= as_of`; PostgreSQL `btree_gist` exclusion constraints reject overlapping enrollment periods and batch/roll periods. Omitted roll numbers receive the lowest available positive integer during the effective period.

Only `active` and `on_hold` enrollments can participate. Destination batches must be `upcoming` or `active`, course/session compatible, active at the destination branch, and within capacity under a `FOR UPDATE` batch lock. Branch transfers validate destination course availability and authorization, update only the enrollment branch, and preserve fees/admission/history.

`on_hold`, `completed`, and `cancelled` close effective participation at the operation boundary. Completed and cancelled statuses are terminal; cancellation requires a reason. RPCs are the transaction boundary and HTTP/RLS layers retain authentication, subscription, entitlement, RBAC, branch and tenant enforcement.

## Verification

Local Supabase migration replay passed, including constraints, permissions and RPCs. Focused BE-03/BE-04 tests, typecheck, lint and build pass. Full integration execution was attempted; unrelated date-sensitive trial/subscription fixture failures remain in the existing suite. No remote migration was run.
