# Feature: academic-sessions-courses-subjects

- **Status:** Complete
- **Branch:** feat/academic-sessions-courses-subjects
- **Owner/session:** Task 12 — Academic Sessions, Courses and Subjects

## Goal & scope
- Outcome: Implement database schema, RLS, atomic PostgreSQL RPCs, REST APIs, permissions/predefined role mappings, entitlement enforcement, and tests for `academic_sessions`, `academic_courses`, `academic_course_branches`, `academic_subjects`, and `academic_course_subjects`.
- In scope:
  - Migration `supabase/migrations/20261204001000_academic_sessions_courses_subjects.sql`:
    - Create `academic_sessions`, `academic_courses`, `academic_course_branches`, `academic_subjects`, and `academic_course_subjects` with constraints, indexes, tenant-aware composite FKs, lifecycle/immutability triggers, and RLS policies.
    - Register `academic.sessions.read`, `academic.sessions.manage`, `academic.courses.read`, `academic.courses.manage`, `academic.subjects.read`, and `academic.subjects.manage` in `institute_permissions`; grant all catalog permissions to `administrator`; grant read permissions (`academic.sessions.read`, `academic.courses.read`, `academic.subjects.read`) to `receptionist`, `accountant`, `counselor`, and `professor`; update `private.initialize_institute_roles` and backfill existing institutes.
    - Add `private.assert_institute_feature_enabled`, `private.allocate_course_code`, `private.allocate_subject_code`, and `authenticated`-only `SECURITY DEFINER` RPCs for atomic session, course, branch availability/pricing, subject, and course-subject operations.
  - Academic modules (`src/modules/academic/`, mounted under `/v1/institutes/:instituteId`):
    - Sessions (`/academic-sessions`): `GET /`, `GET /:sessionId`, `POST /`, `PATCH /:sessionId`, `POST /:sessionId/activate`, `POST /:sessionId/complete`, `POST /:sessionId/archive`.
    - Courses (`/courses`): `GET /`, `GET /:courseId`, `POST /`, `PATCH /:courseId`, `POST /:courseId/deactivate`, `POST /:courseId/reactivate`, `POST /:courseId/archive`, `GET /:courseId/branches`, `PUT /:courseId/branches`, `PUT /:courseId/branches/:branchId`, `PATCH /:courseId/branches/:branchId`, `GET /:courseId/subjects`, `POST /:courseId/subjects`, `PUT /:courseId/subjects/reorder`, `PATCH /:courseId/subjects/reorder`, `DELETE /:courseId/subjects/:subjectId`.
    - Subjects (`/subjects`): `GET /`, `GET /:subjectId`, `POST /`, `PATCH /:subjectId`, `POST /:subjectId/deactivate`, `POST /:subjectId/reactivate`, `POST /:subjectId/archive`.
- Out of scope:
  - Batches (`academic_batches`), classrooms (`institute_classrooms`), professor subject expertise (`academic_professor_subjects`), professor batch assignments (`academic_professor_batch_assignments`), timetables, admissions, and student fee agreements.

## Contracts (only applicable entries)
- Course pagination totals describe the full authorized filtered dataset, including empty and out-of-range pages. Academic related summaries hydrate with the caller's relevant module permission; unrelated module read permissions are not required.
- API:
  - `/v1/institutes/:instituteId/academic-sessions`:
    - `GET /` -> `200 { data: { sessions }, pagination }`
    - `GET /:sessionId` -> `200 { data: { session } }`
    - `POST /` -> `201 { data: { session } }`
    - `PATCH /:sessionId` -> `200 { data: { session } }`
    - `POST /:sessionId/activate` -> `200 { data: { session } }`
    - `POST /:sessionId/complete` -> `200 { data: { session } }`
    - `POST /:sessionId/archive` -> `200 { data: { session } }`
  - `/v1/institutes/:instituteId/courses`:
    - `GET /` -> `200 { data: { courses }, pagination }`
    - `GET /:courseId` -> `200 { data: { course } }`
    - `POST /` -> `201 { data: { course } }`
    - `PATCH /:courseId` -> `200 { data: { course } }`
    - `POST /:courseId/deactivate` -> `200 { data: { course } }`
    - `POST /:courseId/reactivate` -> `200 { data: { course } }`
    - `POST /:courseId/archive` -> `200 { data: { course } }`
    - `GET /:courseId/branches` -> `200 { data: { course_id, branch_availability_type, base_fee, branches } }`
    - `PUT /:courseId/branches` -> `200 { data: { course_id, branch_availability_type, base_fee, branches } }`
    - `PUT /:courseId/branches/:branchId` & `PATCH /:courseId/branches/:branchId` -> `200 { data: { branch } }`
    - `GET /:courseId/subjects` -> `200 { data: { course_id, subjects } }`
    - `POST /:courseId/subjects` -> `201 { data: { course_id, subject, subjects } }`
    - `PUT /:courseId/subjects/reorder` & `PATCH /:courseId/subjects/reorder` -> `200 { data: { course_id, subjects } }`
    - `DELETE /:courseId/subjects/:subjectId` -> `200 { data: { course_id, removed_subject_id, subjects } }`
  - `/v1/institutes/:instituteId/subjects`:
    - `GET /` -> `200 { data: { subjects }, pagination }`
    - `GET /:subjectId` -> `200 { data: { subject } }`
    - `POST /` -> `201 { data: { subject } }`
    - `PATCH /:subjectId` -> `200 { data: { subject } }`
    - `POST /:subjectId/deactivate` -> `200 { data: { subject } }`
    - `POST /:subjectId/reactivate` -> `200 { data: { subject } }`
    - `POST /:subjectId/archive` -> `200 { data: { subject } }`
- Auth/authorization:
  - Uses `requireInstituteAuth`, `requireInstituteContext`, `requireActiveSubscription`, `requireFeatureEntitlement('academic.enabled')`, `requireInstitutePermission` / `requireAnyInstitutePermission`, and `requireBranchAccess`.
  - Institute-wide configuration mutations (sessions, courses, `base_fee`, `branch_availability_type`, full branch list replacement, subjects, course subjects) require `all`-branch access.
  - Branch-specific `fee_override` mutation (`PUT`/`PATCH /courses/:courseId/branches/:branchId`) enforces `requireBranchAccess` for the target active branch and rejects unauthorized or inactive/archived branches.
- Data:
  - Tables: `academic_sessions`, `academic_courses`, `academic_course_branches`, `academic_subjects`, `academic_course_subjects`.
  - Auto-generated codes: `CRS-XXXXXXXX` (courses), `SUB-XXXXXXXX` (subjects).
  - Historical records preserved (`ON DELETE RESTRICT`, lifecycle transitions, archived records immutable).

## Acceptance criteria & verification
| ID | Observable result | Test / evidence | Status |
| --- | --- | --- | --- |
| AC-01 | Schema migration creates 5 tables, constraints, indexes, triggers, RLS, permissions, role mappings, and atomic RPCs | Rolled-back `psql` dry-run + applied `20261204001000` via `supabase db push` to `ghgspbdhbwkqrkcagtvo` + Supabase security/performance advisors | Verified |
| AC-02 | Academic sessions CRUD, date validation, overlapping/multiple active sessions, lifecycle transitions, search/filter/pagination | `tests/academic-structure.unit.test.ts`, `tests/academic-structure.integration.test.ts` | Verified |
| AC-03 | Courses CRUD, unique code generation, duration pair & fee checks, lifecycle, `all`/`selected` availability (incl. new active branches), branch `fee_override` & effective pricing (`0` valid, `null` inherits `base_fee`) | `tests/academic-structure.unit.test.ts`, `tests/academic-structure.integration.test.ts` | Verified |
| AC-04 | Subjects CRUD, unique code generation, lifecycle, reusable course-subject assign/remove/retrieve/reorder, duplicate & cross-institute prevention | `tests/academic-structure.unit.test.ts`, `tests/academic-structure.integration.test.ts` | Verified |
| AC-05 | `academic.enabled` entitlement, academic permissions, predefined role mappings, all-branch vs selected-branch isolation, cross-tenant isolation, and RLS | `tests/academic-structure.integration.test.ts` | Verified |
| AC-06 | `typecheck`, `lint`, `build`, and sequential `vitest` suite pass | `npm run typecheck && npm run lint && npm run build` + `tests/academic-structure.unit.test.ts` (`5/5`), `tests/academic-structure.integration.test.ts` (`1/1`), `20/21` files in full sequential pass + `tests/institute-auth.integration.test.ts` (`2/2`) re-verified | Verified |

## Plan / checkpoints
- [x] Create branch and feature spec
- [x] Author, dry-run, and apply migration `20261204001000_academic_sessions_courses_subjects.sql` and regenerate `src/types/supabase.ts`
- [x] Implement `src/modules/academic/` and mount routes in `src/modules/institutes/`
- [x] Write unit and sequential live Supabase integration tests
- [x] Run checks, verify advisors, and update `docs/STATE.md`, `docs/CHANGELOG.md`, `docs/DECISIONS.md`, and feature spec
