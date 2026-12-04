# Academic Structure Schema

**Version:** 1.0
**Status:** Approved logical schema
**Tables:** 9
**Business requirements:** [Academic Structure Domain](../domains/academic-structure.md)
**Standards:** [Database Standards](./STANDARDS.md)

## Conventions

- All columns are NOT NULL unless marked nullable.
- `PK`: Primary key.
- `FK`: Foreign key.
- `UQ`: Unique constraint.
- Entity IDs use the approved UUID generation mechanism.
- `created_at` and `updated_at` default to `now()`.
- Tenant-owned relationships use composite tenant-aware foreign keys.
- Status values use constrained TEXT.

## 1. academic_sessions

Institute-level academic periods shared across branches.

| Column       | Type        | Constraint / Default |
| ------------ | ----------- | -------------------- |
| id           | UUID        | PK                   |
| institute_id | UUID        | FK → institutes.id   |
| name         | TEXT        |                      |
| start_date   | DATE        |                      |
| end_date     | DATE        |                      |
| status       | TEXT        | Default: upcoming    |
| created_at   | TIMESTAMPTZ |                      |
| updated_at   | TIMESTAMPTZ |                      |

**Statuses:** `upcoming`, `active`, `completed`, `archived`.

**Constraints:**

- UQ `(institute_id, id)`.
- UQ `(institute_id, name)`.
- `end_date >= start_date`.
- Overlapping academic sessions are permitted.
- Multiple active sessions are permitted.
- Archived sessions must preserve historical relationships.

**Indexes:**

- `(institute_id, status)`
- `(institute_id, start_date)`

**Relationships:**

- One session to many academic batches.
- One session to many student enrollments.

Session association is optional for batches and enrollments.

## 2. academic_courses

Authoritative institute-level course and program definitions.

| Column                   | Type          | Constraint / Default |
| ------------------------ | ------------- | -------------------- |
| id                       | UUID          | PK                   |
| institute_id             | UUID          | FK → institutes.id   |
| code                     | TEXT          |                      |
| name                     | TEXT          |                      |
| description              | TEXT          | Nullable             |
| duration_value           | INTEGER       | Nullable             |
| duration_unit            | TEXT          | Nullable             |
| base_fee                 | NUMERIC(14,2) |                      |
| branch_availability_type | TEXT          | Default: all         |
| status                   | TEXT          | Default: active      |
| created_at               | TIMESTAMPTZ   |                      |
| updated_at               | TIMESTAMPTZ   |                      |

**Statuses:** `active`, `inactive`, `archived`.

**Duration units:** `days`, `weeks`, `months`, `years`.

**Branch availability types:** `all`, `selected`.

**Constraints:**

- UQ `(institute_id, id)`.
- UQ `(institute_id, code)`.
- `base_fee >= 0`.
- `duration_value > 0` when provided.
- Duration value and unit must either both exist or both be null.
- Courses may exist without associated subjects.
- Course price changes must not modify existing student fee agreements.

**Indexes:**

- `(institute_id, status)`
- `(institute_id, name)`

**Relationships:**

- One course to many batches.
- One course to many student enrollments.
- Many-to-many relationship with branches.
- Many-to-many relationship with subjects.

Courses and programs use the same entity.

## 3. academic_course_branches

Course availability and optional branch-specific pricing.

| Column       | Type          | Constraint / Default       |
| ------------ | ------------- | -------------------------- |
| institute_id | UUID          | FK → institutes.id         |
| course_id    | UUID          | FK → academic_courses.id   |
| branch_id    | UUID          | FK → institute_branches.id |
| fee_override | NUMERIC(14,2) | Nullable                   |
| created_at   | TIMESTAMPTZ   |                            |
| updated_at   | TIMESTAMPTZ   |                            |

**Primary key:** `(course_id, branch_id)`.

**Constraints:**

- Course and branch must belong to the specified institute.
- `fee_override >= 0` when provided.
- Prevent duplicate course-branch relationships.

### Availability behavior

| Course availability type | Relationship behavior                                                                     |
| ------------------------ | ----------------------------------------------------------------------------------------- |
| all                      | Available at all active branches; relationship rows are needed only for pricing overrides |
| selected                 | Available only at explicitly associated active branches                                   |

New active branches automatically receive courses configured with `all` availability.

### Effective course price

- Use `fee_override` when provided for the applicable branch.
- Otherwise, use `academic_courses.base_fee`.
- A zero-value override represents a valid free offering.
- A null override represents inheritance of the standard course fee.

The applicable price is captured in the student fee agreement during admission.

**Indexes:**

- `(institute_id, course_id)`
- `(institute_id, branch_id)`

## 4. academic_subjects

Reusable institute-level academic subject definitions.

| Column       | Type        | Constraint / Default |
| ------------ | ----------- | -------------------- |
| id           | UUID        | PK                   |
| institute_id | UUID        | FK → institutes.id   |
| code         | TEXT        |                      |
| name         | TEXT        |                      |
| description  | TEXT        | Nullable             |
| status       | TEXT        | Default: active      |
| created_at   | TIMESTAMPTZ |                      |
| updated_at   | TIMESTAMPTZ |                      |

**Statuses:** `active`, `inactive`, `archived`.

**Constraints:**

- UQ `(institute_id, id)`.
- UQ `(institute_id, code)`.
- Subjects may be reused across compatible courses.
- Subject lifecycle changes must preserve dependent academic history.

**Indexes:**

- `(institute_id, status)`
- `(institute_id, name)`

**Relationships:**

- Many-to-many relationship with courses.
- Many-to-many relationship with professors.
- Referenced by teaching assignments, lectures, materials, assignments and examination papers.

## 5. academic_course_subjects

Many-to-many relationship between courses and subjects.

| Column       | Type    | Constraint / Default      |
| ------------ | ------- | ------------------------- |
| institute_id | UUID    | FK → institutes.id        |
| course_id    | UUID    | FK → academic_courses.id  |
| subject_id   | UUID    | FK → academic_subjects.id |
| sort_order   | INTEGER | Default: 0                |

**Primary key:** `(course_id, subject_id)`.

**Constraints:**

- Course and subject must belong to the specified institute.
- Prevent duplicate subject associations.
- `sort_order >= 0`.
- Removing an association must not invalidate historical academic records.

**Indexes:**

- `(institute_id, course_id, sort_order)`
- `(institute_id, subject_id)`

Courses without subjects do not require relationship records.

## 6. academic_batches

Branch-level operational student groups associated with courses.

| Column       | Type        | Constraint / Default                |
| ------------ | ----------- | ----------------------------------- |
| id           | UUID        | PK                                  |
| institute_id | UUID        | FK → institutes.id                  |
| branch_id    | UUID        | FK → institute_branches.id          |
| course_id    | UUID        | FK → academic_courses.id            |
| session_id   | UUID        | Nullable, FK → academic_sessions.id |
| code         | TEXT        |                                     |
| name         | TEXT        |                                     |
| description  | TEXT        | Nullable                            |
| capacity     | INTEGER     | Nullable                            |
| start_date   | DATE        | Nullable                            |
| end_date     | DATE        | Nullable                            |
| status       | TEXT        | Default: active                     |
| created_at   | TIMESTAMPTZ |                                     |
| updated_at   | TIMESTAMPTZ |                                     |

**Proposed statuses:** `upcoming`, `active`, `completed`, `cancelled`, `archived`.

**Constraints:**

- UQ `(institute_id, id)`.
- UQ `(institute_id, code)`.
- Branch, course and optional session must belong to the same institute.
- Course must be available at the selected branch when creating the batch.
- `capacity > 0` when provided.
- End date cannot precede start date when both exist.
- Null capacity represents no configured batch limit.
- Configured capacity must be enforced transactionally.

**Indexes:**

- `(institute_id, branch_id, status)`
- `(institute_id, course_id, status)`
- `(institute_id, session_id)`

**Relationships:**

- One batch belongs to one branch and one course.
- One batch may belong to one academic session.
- One batch to many professor assignments.
- One batch to many historical student batch assignments.
- One batch to many timetables, lectures and attendance sessions.

Current student occupancy derives from effective `student_batch_assignments`.

Do not persist student counts, permanent classroom assignments or duplicated course pricing.

## 7. academic_professor_subjects

Professor subject expertise relationships.

| Column       | Type | Constraint                   |
| ------------ | ---- | ---------------------------- |
| institute_id | UUID | FK → institutes.id           |
| professor_id | UUID | FK → institute_professors.id |
| subject_id   | UUID | FK → academic_subjects.id    |

**Primary key:** `(professor_id, subject_id)`.

**Constraints:**

- Professor and subject must belong to the specified institute.
- Prevent duplicate expertise relationships.

**Indexes:**

- `(institute_id, professor_id)`
- `(institute_id, subject_id)`

Subject expertise represents teaching capability, not actual teaching assignments or administrative authorization.

## 8. academic_professor_batch_assignments

Effective-dated professor teaching assignments.

| Column       | Type        | Constraint / Default                |
| ------------ | ----------- | ----------------------------------- |
| id           | UUID        | PK                                  |
| institute_id | UUID        | FK → institutes.id                  |
| professor_id | UUID        | FK → institute_professors.id        |
| batch_id     | UUID        | FK → academic_batches.id            |
| subject_id   | UUID        | Nullable, FK → academic_subjects.id |
| start_date   | DATE        |                                     |
| end_date     | DATE        | Nullable                            |
| status       | TEXT        | Default: active                     |
| created_at   | TIMESTAMPTZ |                                     |
| updated_at   | TIMESTAMPTZ |                                     |

**Statuses:** `active`, `inactive`, `completed`, `cancelled`.

**Constraints:**

- UQ `(institute_id, id)`.
- Professor, batch and optional subject must belong to the same institute.
- When provided, the subject must belong to the batch's course at assignment time.
- `end_date >= start_date` when provided.
- Prevent duplicate effective assignments for the same professor, batch and subject combination.
- Null subject associations must be handled explicitly during duplicate detection.
- Multiple professors may teach the same batch or subject.
- Professors may have simultaneous assignments across multiple batches.
- Preserve historical assignments when teaching responsibilities change.

**Indexes:**

- `(institute_id, professor_id, status)`
- `(institute_id, batch_id, status)`
- `(institute_id, subject_id)`

Teaching assignments do not automatically grant administrative branch access.

Actual scheduling conflicts are enforced by the academic operations domain.

## 9. institute_classrooms

Branch-owned physical teaching spaces.

| Column       | Type        | Constraint / Default       |
| ------------ | ----------- | -------------------------- |
| id           | UUID        | PK                         |
| institute_id | UUID        | FK → institutes.id         |
| branch_id    | UUID        | FK → institute_branches.id |
| code         | TEXT        |                            |
| name         | TEXT        |                            |
| capacity     | INTEGER     | Nullable                   |
| description  | TEXT        | Nullable                   |
| amenities    | JSONB       | Default: {}                |
| status       | TEXT        | Default: active            |
| created_at   | TIMESTAMPTZ |                            |
| updated_at   | TIMESTAMPTZ |                            |

**Statuses:** `active`, `inactive`, `archived`.

**Constraints:**

- UQ `(institute_id, id)`.
- UQ `(institute_id, branch_id, code)`.
- Branch must belong to the specified institute.
- `capacity > 0` when provided.
- Amenities require a validated JSONB structure.
- Archived classrooms must preserve historical lecture relationships.

**Indexes:**

- `(institute_id, branch_id, status)`

**Relationships:**

- One branch to many classrooms.
- One classroom to many timetable entries and lecture occurrences over time.

Classrooms are allocated through scheduling rather than permanent batch ownership.

## 10. Relationship Summary

| Parent               | Child                                | Cardinality   |
| -------------------- | ------------------------------------ | ------------- |
| institutes           | academic_sessions                    | 1:N           |
| institutes           | academic_courses                     | 1:N           |
| institutes           | academic_subjects                    | 1:N           |
| academic_courses     | institute_branches                   | M:N           |
| academic_courses     | academic_subjects                    | M:N           |
| academic_courses     | academic_batches                     | 1:N           |
| institute_branches   | academic_batches                     | 1:N           |
| academic_sessions    | academic_batches                     | 1:N, optional |
| institute_professors | academic_subjects                    | M:N           |
| institute_professors | academic_professor_batch_assignments | 1:N           |
| academic_batches     | academic_professor_batch_assignments | 1:N           |
| academic_subjects    | academic_professor_batch_assignments | 1:N, optional |
| institute_branches   | institute_classrooms                 | 1:N           |

## 11. Transactional Invariants

### Course availability and pricing

- Update availability mode and associated branch relationships atomically.
- Validate branch ownership and applicable status.
- Preserve existing student financial agreements.
- Prevent new incompatible batch creation and admissions.

### Batch capacity

- Validate capacity against effective student assignments.
- Serialize concurrent operations affecting occupancy.
- Prevent simultaneous admissions or transfers from exceeding configured capacity.
- Capacity reductions must follow approved operational policies.

### Professor assignment

- Validate professor, batch and subject relationships.
- Prevent duplicate effective teaching assignments.
- Preserve previous assignment history.
- Do not modify administrative permissions implicitly.

### Academic lifecycle

- Validate dependent records before archiving academic entities.
- Preserve historical enrollments, attendance, examination results and financial records.
- Do not cascade-delete academic history.

## 12. Tenant Isolation

All nine tables are tenant-owned.

- Apply institute-scoped RLS policies.
- Enforce tenant-aware composite foreign keys.
- Institute-level academic entities remain shared across authorized branches.
- Branch-scoped batch and classroom operations require applicable branch authorization.
- Course branch pricing changes require authorization for the affected scope.
- Professor teaching assignments must not bypass administrative permissions.

## 13. Migration Dependency Order

Requires the foundation schema.

1. `academic_sessions`
2. `academic_courses`
3. `academic_course_branches`
4. `academic_subjects`
5. `academic_course_subjects`
6. `academic_batches`
7. `academic_professor_subjects`
8. `academic_professor_batch_assignments`
9. `institute_classrooms`

Apply applicable foreign keys, uniqueness constraints, indexes and RLS policies.

## 14. Pending Implementation Decisions

- Implemented in `supabase/migrations/20261204001000_academic_sessions_courses_subjects.sql` and `DEC-2026-016`: `academic_sessions` (`upcoming`, `active`, `completed`, `archived`), `academic_courses` (`CRS-XXXXXXXX` codes, `active`/`inactive`/`archived`), `academic_course_branches`, `academic_subjects` (`SUB-XXXXXXXX` codes, `active`/`inactive`/`archived`), and `academic_course_subjects`, with `academic.sessions.*`/`academic.courses.*`/`academic.subjects.*` permissions, `academic.enabled` entitlement gating, and `all` vs `selected` branch-scope enforcement.
- Implemented in `supabase/migrations/20261204090000_academic_batches_and_classrooms.sql`, `supabase/migrations/20261204091500_grant_batch_classroom_rls_helper.sql`, and `DEC-2026-017`: `academic_batches` (`BAT-XXXXXXXX` institute-unique codes; `upcoming`, `active`, `completed`, `cancelled`, `archived`, default `active`; active branch + active course availability validation; optional `upcoming`/`active` session association; historical preservation when course availability changes; derived effective occupancy & transactional capacity-reduction/assignment readiness helpers) and `institute_classrooms` (`CLS-XXXXXXXX` branch-unique codes; `active`/`inactive`/`archived`; strict validated `amenities` JSONB contract; scheduling availability helper), with `academic.batches.*` / `academic.classrooms.*` permissions, `academic.enabled` entitlement gating, and branch-scoped RLS.
- Implemented in `supabase/migrations/20261204100000_professor_academic_assignments.sql` and `DEC-2026-018`: `academic_professor_subjects` and `academic_professor_batch_assignments` (`active` [default], `inactive`, `completed`, `cancelled`), with inclusive `daterange(start_date, end_date, '[]')` partial `btree_gist` non-overlap exclusion constraints (handling both non-null and null `subject_id`), course-matched optional `subject_id`, immutable `professor_id`/`batch_id` and terminal `completed`/`cancelled` preservation, `academic.professor_assignments.*` permissions, `academic.enabled` entitlement gating, branch-scoped RLS, and zero implicit CRM/branch escalation.
- Remaining pending decisions:
  - Historical course curriculum preservation.
  - Historical branch pricing requirements beyond fee agreement snapshots.
  - Academic session consistency between batches and enrollments.
  - Classroom capacity enforcement during lecture scheduling.

Resolve applicable decisions before implementing affected migrations or operations.
