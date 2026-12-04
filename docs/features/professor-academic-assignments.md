# Feature: professor-academic-assignments

- **Status:** Complete
- **Branch:** feat/professor-academic-assignments
- **Owner/session:** Task 14 — Professor Academic Assignments

## Goal & scope
- Outcome: Implement database schema, RLS, atomic PostgreSQL RPCs, REST APIs, permissions/predefined role mappings, entitlement enforcement, and tests for `academic_professor_subjects` and `academic_professor_batch_assignments`.
- In scope:
  - Migration `supabase/migrations/20261204100000_professor_academic_assignments.sql`:
    - Create `academic_professor_subjects` and `academic_professor_batch_assignments` with tenant-aware composite foreign keys, constraints, `btree_gist` overlapping assignment exclusion constraints (including explicit null `subject_id` handling), indexes, triggers, and RLS policies.
    - Register `academic.professor_assignments.read` and `academic.professor_assignments.manage` in `institute_permissions`; grant both to `administrator` and `.read` to `receptionist`, `accountant`, `counselor`, and `professor`; update `private.initialize_institute_roles` and backfill existing institutes.
    - Add validation triggers, branch-scope helpers, and `authenticated`-only `SECURITY DEFINER` RPCs for professor subject expertise and batch teaching assignments.
  - Academic module (`src/modules/academic/professor-assignments/`, mounted under `/v1/institutes/:instituteId`):
    - Professor Subject Expertise: `GET /professor-subjects`, `GET /professors/:professorId/subjects`, `POST /professors/:professorId/subjects`, `DELETE /professors/:professorId/subjects/:subjectId`.
    - Professor Batch Assignments: `GET /professor-assignments`, `GET /professor-assignments/:assignmentId`, `POST /professor-assignments`, `PATCH /professor-assignments/:assignmentId`, `POST /professor-assignments/:assignmentId/deactivate`, `POST /professor-assignments/:assignmentId/reactivate`, `POST /professor-assignments/:assignmentId/complete`, `POST /professor-assignments/:assignmentId/cancel`, `GET /professors/:professorId/assignments`, `GET /batches/:batchId/professors`.
- Out of scope:
  - Timetables, lecture scheduling conflicts, substitutions, attendance, student admissions/enrollments, and examinations.

## Contracts (only applicable entries)
- API:
  - `/v1/institutes/:instituteId/professors/:professorId/subjects`:
    - `GET /` -> `200 { data: { professor_id, subjects } }`
    - `POST /` -> `201 { data: { professor_id, subject, subjects } }` (body: `{ subject_id }`)
    - `DELETE /:subjectId` -> `200 { data: { professor_id, removed_subject_id, subjects } }`
  - `/v1/institutes/:instituteId/professor-subjects`:
    - `GET /` -> `200 { data: { professor_subjects }, pagination }` (filters: `professor_id`, `subject_id`, `limit`, `offset`)
  - `/v1/institutes/:instituteId/professor-assignments`:
    - `GET /` -> `200 { data: { assignments }, pagination }` (filters: `professor_id`, `batch_id`, `branch_id`, `course_id`, `subject_id`, `status`, `effective_on`, `limit`, `offset`)
    - `GET /:assignmentId` -> `200 { data: { assignment } }`
    - `POST /` -> `201 { data: { assignment } }` (required: `professor_id`, `batch_id`, `start_date`; optional: `subject_id`, `end_date`, `status` [`active`|`inactive`, default `active`])
    - `PATCH /:assignmentId` -> `200 { data: { assignment } }` (mutable when `active`/`inactive`: `subject_id`, `start_date`, `end_date`)
    - `POST /:assignmentId/deactivate` -> `200 { data: { assignment } }` (`active` -> `inactive`)
    - `POST /:assignmentId/reactivate` -> `200 { data: { assignment } }` (`inactive` -> `active`)
    - `POST /:assignmentId/complete` -> `200 { data: { assignment } }` (`active`|`inactive` -> `completed`, optional `{ end_date }`)
    - `POST /:assignmentId/cancel` -> `200 { data: { assignment } }` (`active`|`inactive` -> `cancelled`)
  - Convenience read aliases:
    - `GET /v1/institutes/:instituteId/professors/:professorId/assignments` -> `200 { data: { professor_id, assignments }, pagination }`
    - `GET /v1/institutes/:instituteId/batches/:batchId/professors` -> `200 { data: { batch_id, assignments }, pagination }`
- Auth/authorization:
  - Uses `requireInstituteAuth`, `requireInstituteContext`, `requireActiveSubscription`, `requireFeatureEntitlement('academic.enabled')`, `requireInstitutePermission` / `requireAnyInstitutePermission`, and `requireBranchAccess`.
  - Reads are dashboard-accessible (`requireSubscription: false`) and scoped to authorized branches via RLS and service-level checks.
  - Mutations require active subscription, `academic.enabled` entitlement, `academic.professor_assignments.manage`, and authorized branch scope (`batch.branch_id` for batch assignments; professor branch containment / all-branch access for subject expertise).
  - Teaching assignments and subject expertise never grant CRM permissions or administrative branch access.
  - A professor whose member has selected-branch access with no assigned branches requires an actor with all-branch authority for expertise mutations. Assignment-only custom roles receive authorized professor/batch/subject summaries without unrelated module read permissions.
- Data:
  - Tables: `academic_professor_subjects`, `academic_professor_batch_assignments`.
  - Composite tenant-aware FKs (`ON DELETE RESTRICT`), no `DELETE` on `academic_professor_batch_assignments`, `completed` and `cancelled` assignments immutable.
  - Two partial `btree_gist` exclusion constraints (`WHERE status = 'active' AND subject_id IS NOT NULL` and `WHERE status = 'active' AND subject_id IS NULL`) prevent overlapping effective `daterange(start_date, end_date, '[]')` for the same `(institute_id, professor_id, batch_id, subject_id)`.

## Acceptance criteria & verification
| ID | Observable result | Test / evidence | Status |
| --- | --- | --- | --- |
| AC-01 | Migration creates `academic_professor_subjects` and `academic_professor_batch_assignments`, FKs, exclusion constraints, indexes, triggers, RLS, permissions, role mappings, and atomic RPCs | Rolled-back `psql` dry-run + applied `20261204100000` via `supabase db push` to `ghgspbdhbwkqrkcagtvo` + Supabase security/performance advisors | Verified |
| AC-02 | Subject expertise assign/list/remove, duplicate & cross-institute prevention, ineligible professor/subject rejection, and non-cascade preservation | `tests/professor-academic-assignments.unit.test.ts`, `tests/professor-academic-assignments.integration.test.ts` | Verified |
| AC-03 | Batch teaching assignment create/list/get/update/lifecycle transitions (`active`, `inactive`, `completed`, `cancelled`), optional/course-matched `subject_id`, date validation, nullable subject & non-nullable subject overlap prevention, ineligible professor/batch/subject rejection, historical preservation | `tests/professor-academic-assignments.unit.test.ts`, `tests/professor-academic-assignments.integration.test.ts` | Verified |
| AC-04 | `academic.enabled` entitlement, `academic.professor_assignments.*` permissions, predefined role mappings, branch-scoped isolation, non-escalation of CRM/branch access, cross-tenant isolation, and direct RLS | `tests/professor-academic-assignments.integration.test.ts` | Verified |
| AC-05 | `typecheck`, `lint`, `build`, and sequential `vitest` suite pass | `npm run typecheck && npm run lint && npm run build` + sequential `vitest` (`16/16` files, `84/84` tests) | Verified |

## Plan / checkpoints
- [x] Create feature branch and specification
- [x] Author, dry-run, and apply migration `20261204100000_professor_academic_assignments.sql`, verify advisors, and regenerate `src/types/supabase.ts`
- [x] Implement `src/modules/academic/professor-assignments/` and mount routes
- [x] Write unit and sequential live Supabase integration tests
- [x] Run checks and update `docs/STATE.md`, `docs/CHANGELOG.md`, `docs/DECISIONS.md`, `docs/database/02-academic-structure.md`, and feature spec
