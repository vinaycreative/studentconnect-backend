# Feature: academic-batches-classrooms

- **Status:** Complete
- **Branch:** feat/academic-batches-classrooms
- **Owner/session:** Task 13 — Batch and Classroom Management

## Goal & scope
- Outcome: Implement database schema, RLS, atomic PostgreSQL RPCs, REST APIs, permissions/predefined role mappings, entitlement enforcement, and tests for `academic_batches` and `institute_classrooms`.
- In scope:
  - Migration `supabase/migrations/20261204090000_academic_batches_and_classrooms.sql`:
    - Create `academic_batches` and `institute_classrooms` with tenant-aware composite foreign keys, constraints, indexes, triggers, and branch-scoped RLS policies.
    - Register `academic.batches.read`, `academic.batches.manage`, `academic.classrooms.read`, and `academic.classrooms.manage` in `institute_permissions`; grant all catalog permissions to `administrator`; grant `.read` permissions (`academic.batches.read`, `academic.classrooms.read`) to `receptionist`, `accountant`, `counselor`, and `professor`; update `private.initialize_institute_roles` and backfill existing institutes.
    - Add `private.allocate_batch_code`, `private.allocate_classroom_code`, `private.is_valid_classroom_amenities`, `private.get_academic_batch_effective_occupancy`, `private.assert_academic_batch_accepts_assignment`, `private.assert_classroom_available_for_scheduling`, lifecycle/immutability triggers, and `authenticated`-only `SECURITY DEFINER` RPCs.
  - Academic modules (`src/modules/academic/`, mounted under `/v1/institutes/:instituteId`):
    - Batches (`/batches`): `GET /`, `GET /:batchId`, `POST /`, `PATCH /:batchId`, `POST /:batchId/activate`, `POST /:batchId/complete`, `POST /:batchId/cancel`, `POST /:batchId/archive`.
    - Classrooms (`/classrooms`): `GET /`, `GET /:classroomId`, `POST /`, `PATCH /:classroomId`, `POST /:classroomId/deactivate`, `POST /:classroomId/reactivate`, `POST /:classroomId/archive`.
- Out of scope:
  - Professor subject expertise (`academic_professor_subjects`), professor batch assignments (`academic_professor_batch_assignments`), student admissions/enrollments, student batch assignments, timetables, lecture scheduling, and attendance.

## Contracts (only applicable entries)
- API:
  - `/v1/institutes/:instituteId/batches`:
    - `GET /` -> `200 { data: { batches }, pagination }` (supports `search`, `branch_id`, `course_id`, `session_id`, `status`, `include_archived`, `limit`, `offset`)
    - `GET /:batchId` -> `200 { data: { batch } }`
    - `POST /` -> `201 { data: { batch } }` (required: `branch_id`, `course_id`, `name`; optional: `session_id`, `description`, `capacity`, `start_date`, `end_date`, `status` [`upcoming`|`active`, default `active`])
    - `PATCH /:batchId` -> `200 { data: { batch } }` (mutable: `name`, `session_id`, `description`, `capacity`, `start_date`, `end_date`)
    - `POST /:batchId/activate` -> `200 { data: { batch } }` (`upcoming` -> `active`)
    - `POST /:batchId/complete` -> `200 { data: { batch } }` (`active` -> `completed`)
    - `POST /:batchId/cancel` -> `200 { data: { batch } }` (`upcoming`|`active` -> `cancelled`)
    - `POST /:batchId/archive` -> `200 { data: { batch } }` (`upcoming`|`active`|`completed`|`cancelled` -> `archived`)
  - `/v1/institutes/:instituteId/classrooms`:
    - `GET /` -> `200 { data: { classrooms }, pagination }` (supports `search`, `branch_id`, `status`, `include_archived`, `limit`, `offset`)
    - `GET /:classroomId` -> `200 { data: { classroom } }`
    - `POST /` -> `201 { data: { classroom } }` (required: `branch_id`, `name`; optional: `capacity`, `description`, `amenities`)
    - `PATCH /:classroomId` -> `200 { data: { classroom } }` (mutable: `name`, `capacity`, `description`, `amenities`)
    - `POST /:classroomId/deactivate` -> `200 { data: { classroom } }` (`active` -> `inactive`)
    - `POST /:classroomId/reactivate` -> `200 { data: { classroom } }` (`inactive` -> `active`)
    - `POST /:classroomId/archive` -> `200 { data: { classroom } }` (`active`|`inactive` -> `archived`)
- Auth/authorization:
  - Uses `requireInstituteAuth`, `requireInstituteContext`, `requireActiveSubscription`, `requireFeatureEntitlement('academic.enabled')`, `requireInstitutePermission` / `requireAnyInstitutePermission`, and `requireBranchAccess`.
  - Reads are dashboard-accessible (`requireSubscription: false`) and scoped to authorized branches via RLS and service-level branch checks.
  - Mutations require active subscription, `academic.enabled` entitlement, `.manage` permission, and authorized branch scope.
- Data:
  - Tables: `academic_batches`, `institute_classrooms`.
  - Auto-generated codes: `BAT-XXXXXXXX` (institute-unique), `CLS-XXXXXXXX` (branch-unique within institute).
  - Historical records preserved (`ON DELETE RESTRICT`, no `DELETE`, archived records immutable).
  - No persisted student occupancy counters and no permanent batch-to-classroom links.

## Acceptance criteria & verification
| ID | Observable result | Test / evidence | Status |
| --- | --- | --- | --- |
| AC-01 | Migration creates `academic_batches` and `institute_classrooms`, constraints, indexes, triggers, RLS, permissions, role mappings, capacity/scheduling helpers, and atomic RPCs | Rolled-back `psql` dry-run + applied `20261204090000` & `20261204091500` via `supabase db push` to `ghgspbdhbwkqrkcagtvo` + Supabase security/performance advisors | Verified |
| AC-02 | Batch CRUD, unique `BAT-XXXXXXXX` code, active branch & course availability check, optional session validation, capacity/date checks, lifecycle transitions, search/filters/pagination | `tests/academic-batches-classrooms.unit.test.ts`, `tests/academic-batches-classrooms.integration.test.ts` | Verified |
| AC-03 | Classroom CRUD, unique `CLS-XXXXXXXX` code per institute+branch, positive capacity, strict JSONB `amenities` validation, lifecycle transitions, search/filters/pagination | `tests/academic-batches-classrooms.unit.test.ts`, `tests/academic-batches-classrooms.integration.test.ts` | Verified |
| AC-04 | Capacity reduction guard & assignment/scheduling preparation helpers without redundant occupancy counters; historical preservation when course availability changes | Rolled-back `psql` verification of `private.get_academic_batch_effective_occupancy`, `private.assert_academic_batch_accepts_assignment`, `private.assert_classroom_available_for_scheduling` + `tests/academic-batches-classrooms.integration.test.ts` | Verified |
| AC-05 | `academic.enabled` entitlement, batch/classroom permissions, predefined role mappings, branch-scoped isolation, cross-tenant isolation, and RLS | `tests/academic-batches-classrooms.integration.test.ts` | Verified |
| AC-06 | `typecheck`, `lint`, `build`, and sequential `vitest` suite pass | `npm run typecheck && npm run lint && npm run build`, all 12 unit test files (`71/71`), `tests/academic-batches-classrooms.integration.test.ts` (`4/4`), `tests/academic-structure.integration.test.ts` (`1/1`) | Verified |

## Plan / checkpoints
- [x] Create feature branch and specification
- [x] Author, dry-run, and apply migration `20261204090000_academic_batches_and_classrooms.sql` (+ `20261204091500_grant_batch_classroom_rls_helper.sql`), verify advisors, and regenerate `src/types/supabase.ts`
- [x] Implement `src/modules/academic/batches/` and `src/modules/academic/classrooms/` and mount routes
- [x] Write unit and sequential live Supabase integration tests (reusing accounts cleanly)
- [x] Run checks and update `docs/STATE.md`, `docs/CHANGELOG.md`, `docs/DECISIONS.md`, `docs/database/02-academic-structure.md`, and feature spec
