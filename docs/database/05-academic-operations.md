# Academic Operations Schema

**Version:** 1.0
**Status:** Approved logical schema
**Tables:** 14
**Business requirements:** [Academic Operations Domain](../domains/academic-operations.md)
**Standards:** [Database Standards](./STANDARDS.md)

## Conventions

- All columns are NOT NULL unless marked nullable.
- `PK`: Primary key.
- `FK`: Foreign key.
- `UQ`: Unique constraint.
- Entity IDs use the approved UUID generation mechanism.
- `created_at` and `updated_at` default to `now()` where present.
- Tenant-owned relationships use composite tenant-aware foreign keys.
- Academic marks use `NUMERIC(8,2)`.
- Status values use constrained TEXT.
- Recurring schedules use institute-local time.
- Individual scheduled occurrences use absolute timestamps.

## 1. academic_timetables

Recurring weekly lecture schedules for academic batches.

| Column          | Type        | Constraint / Default                   |
| --------------- | ----------- | -------------------------------------- |
| id              | UUID        | PK                                     |
| institute_id    | UUID        | FK → institutes.id                     |
| batch_id        | UUID        | FK → academic_batches.id               |
| professor_id    | UUID        | FK → institute_professors.id           |
| subject_id      | UUID        | Nullable, FK → academic_subjects.id    |
| classroom_id    | UUID        | Nullable, FK → institute_classrooms.id |
| day_of_week     | SMALLINT    |                                        |
| start_time      | TIME        |                                        |
| end_time        | TIME        |                                        |
| effective_from  | DATE        |                                        |
| effective_until | DATE        | Nullable                               |
| status          | TEXT        | Default: active                        |
| created_by      | UUID        | FK → institute_members.id              |
| created_at      | TIMESTAMPTZ |                                        |
| updated_at      | TIMESTAMPTZ |                                        |

**Statuses:** `active`, `inactive`, `archived`.

**Lifecycle:** Create as `active`; allow `active` ↔ `inactive`; archive active or inactive records as a terminal state.

**Day convention:** ISO weekday numbering, Monday = 1 and Sunday = 7.

**Constraints:**

- UQ `(institute_id, id)`.
- All related entities must belong to the same institute.
- `day_of_week` must be between 1 and 7.
- `end_time > start_time`.
- Effective end date cannot precede effective start date.
- Subject must belong to the batch's course when provided.
- Classroom must belong to the batch's branch when provided.
- Professor must have applicable teaching authorization.
- Prevent conflicting recurring schedules for the same batch, professor or classroom during overlapping effective periods.
- Preserve existing completed lectures when modifying schedules.

**Indexes:**

- `(institute_id, batch_id, status)`
- `(institute_id, professor_id, day_of_week)`
- `(institute_id, classroom_id, day_of_week)`
- `(institute_id, status, effective_from)`

Each record represents one recurring weekly schedule, not an individual lecture.

**Approved generation policy:** Generate idempotently on request for the rolling 30-day window beginning on the current institute-local date; exclude past occurrences and applicable institute-wide or branch holidays.

**Approved timezone and DST policy:** Resolve local recurrence dates and times using the institute's IANA timezone. Skip and return any date whose start or end local time does not exist in a spring-forward gap. For an ambiguous fall-back time, choose the earlier absolute instant. Institute timezone changes leave existing lecture timestamps unchanged; new generation uses the updated timezone and the local-date occurrence key prevents duplicates.

The approved timezone and DST policy above is authoritative. Future generation uses the institute's current IANA timezone; existing lecture timestamps remain unchanged, and the local-date occurrence key prevents duplicate occurrences after a timezone change.

**DST implementation note:** PostgreSQL's default conversion normalizes nonexistent times using the pre-transition offset and resolves ambiguous times using the post-transition standard-time offset. BE-01 applies the approved policy explicitly rather than relying on that default. See [PostgreSQL handling of invalid or ambiguous timestamps](https://www.postgresql.org/docs/current/datetime-invalid-input.html).

## 2. academic_lectures

Individual scheduled lecture occurrences.

| Column              | Type        | Constraint / Default                   |
| ------------------- | ----------- | -------------------------------------- |
| id                  | UUID        | PK                                     |
| institute_id        | UUID        | FK → institutes.id                     |
| timetable_id        | UUID        | Nullable, FK → academic_timetables.id  |
| batch_id            | UUID        | FK → academic_batches.id               |
| professor_id        | UUID        | FK → institute_professors.id           |
| subject_id          | UUID        | Nullable, FK → academic_subjects.id    |
| classroom_id        | UUID        | Nullable, FK → institute_classrooms.id |
| title               | TEXT        | Nullable                               |
| starts_at           | TIMESTAMPTZ |                                        |
| ends_at             | TIMESTAMPTZ |                                        |
| original_starts_at  | TIMESTAMPTZ | Nullable                               |
| original_local_date | DATE        | Nullable                               |
| topic               | TEXT        | Nullable                               |
| notes               | TEXT        | Nullable                               |
| status              | TEXT        | Default: scheduled                     |
| cancellation_reason | TEXT        | Nullable                               |
| created_at          | TIMESTAMPTZ |                                        |
| updated_at          | TIMESTAMPTZ |                                        |

**Statuses:** `scheduled`, `in_progress`, `completed`, `cancelled`.

**Lifecycle:** `scheduled` may transition to `in_progress` or `cancelled`; `in_progress` may transition to `completed` or `cancelled`; terminal statuses cannot transition.

**Constraints:**

- UQ `(institute_id, id)`.
- All related entities must belong to the same institute.
- `ends_at > starts_at`.
- Generated lectures require a timetable reference and original occurrence timestamp.
- Manually created one-off lectures may have a null timetable reference.
- UQ `(institute_id, timetable_id, original_local_date)` for generated occurrences.
- Generated lecture and originating timetable must correspond to the same batch.
- Subject must be compatible with the batch's course.
- Classroom must belong to the batch's branch.
- Cancelled lectures require a cancellation reason.
- Prevent overlapping non-cancelled lecture allocations for the same professor, batch or classroom.
- Preserve completed lecture history.

### Lecture generation

- Generate upcoming occurrences within the approved rolling 30-day window through an authorized API operation; background workers are deferred.
- Respect timetable effective dates, institute timezone and applicable holidays.
- Repeated generation must not create duplicate occurrences.
- Preserve `original_starts_at` when rescheduling generated lectures.
- Timetable updates reconcile future, untouched `scheduled` generated occurrences. Preserve completed, in-progress, cancelled, manually created, and rescheduled occurrences.
- A substitute professor must have an active batch teaching assignment effective on the lecture date and matching its subject or having a null subject.
- Holiday changes do not rewrite existing lectures. Holiday management APIs are outside BE-01.
- Scheduling write RPCs serialize per institute and check overlapping recurring and occurrence allocations in the same transaction. Cancelled lectures do not reserve resources.
- Substitution reasons are appended to lecture notes. A shared institute audit-log implementation is not yet present; BE-01 does not add a second audit table.

**Indexes:**

- `(institute_id, batch_id, starts_at)`
- `(institute_id, professor_id, starts_at)`
- `(institute_id, classroom_id, starts_at)`
- `(institute_id, status, starts_at)`
- `(institute_id, timetable_id)`

Lecture scheduling conflicts require database-backed temporal constraints or equivalent concurrency-safe enforcement.

## 3. academic_holidays

Institute-wide and branch-specific holiday periods.

| Column       | Type        | Constraint / Default                 |
| ------------ | ----------- | ------------------------------------ |
| id           | UUID        | PK                                   |
| institute_id | UUID        | FK → institutes.id                   |
| branch_id    | UUID        | Nullable, FK → institute_branches.id |
| name         | TEXT        |                                      |
| description  | TEXT        | Nullable                             |
| start_date   | DATE        |                                      |
| end_date     | DATE        |                                      |
| created_by   | UUID        | FK → institute_members.id            |
| created_at   | TIMESTAMPTZ |                                      |
| updated_at   | TIMESTAMPTZ |                                      |

**Constraints:**

- UQ `(institute_id, id)`.
- Branch and responsible member must belong to the same institute.
- `end_date >= start_date`.
- Null branch represents an institute-wide holiday.
- Institute-wide holiday changes require applicable institute-level authorization.
- Creating a branch holiday or reassigning a holiday requires an active target branch; existing holiday details may be edited while its branch is inactive if no reassignment occurs.
- Holiday changes must not silently remove historical academic records.
- The implemented holiday API uses the existing row shape: holidays have no status lifecycle, and `DELETE` removes the holiday configuration row. Deletion does not modify lecture or attendance records.

**Indexes:**

- `(institute_id, start_date, end_date)`
- `(institute_id, branch_id, start_date, end_date)`

Overlapping holiday periods may exist. Lecture generation must evaluate their combined applicability without duplicating effects.

**Approved BE-01 interaction:** Holidays suppress generation for matching dates. Creating, editing, or removing a holiday does not alter already-generated lectures. A later generation request may create a previously holiday-suppressed occurrence if the holiday no longer applies and the date remains within the generation window. BE-02 CRUD operations preserve this behavior.

## 4. academic_attendance_sessions

Attendance events for daily batch or individual lecture attendance.

| Column          | Type        | Constraint / Default                |
| --------------- | ----------- | ----------------------------------- |
| id              | UUID        | PK                                  |
| institute_id    | UUID        | FK → institutes.id                  |
| batch_id        | UUID        | FK → academic_batches.id            |
| lecture_id      | UUID        | Nullable, FK → academic_lectures.id |
| attendance_date | DATE        |                                     |
| attendance_type | TEXT        |                                     |
| status          | TEXT        | Default: draft                      |
| marked_by       | UUID        | FK → institute_members.id           |
| finalized_by    | UUID        | Nullable, FK → institute_members.id |
| finalized_at    | TIMESTAMPTZ | Nullable                            |
| created_at      | TIMESTAMPTZ |                                     |
| updated_at      | TIMESTAMPTZ |                                     |

**Attendance types:** `daily`, `lecture`.

**Statuses:** `draft`, `finalized`, `cancelled`.

**Constraints:**

- UQ `(institute_id, id)`.
- All related entities must belong to the same institute.
- Daily attendance requires a null `lecture_id`.
- Lecture attendance requires a non-null `lecture_id`.
- Referenced lecture must belong to the specified batch.
- Lecture attendance date must correspond to the applicable lecture date in institute-local time.
- Finalized sessions require `finalized_by` and `finalized_at`.
- Prevent duplicate attendance sessions.
- Cancelled attendance sessions must not contribute to effective attendance reports.

**Uniqueness:**

- Partial UQ `(batch_id, attendance_date)` WHERE `attendance_type = 'daily'`.
- Partial UQ `(lecture_id)` WHERE `attendance_type = 'lecture'`.

**Indexes:**

- `(institute_id, batch_id, attendance_date)`
- `(institute_id, attendance_date, status)`
- `(institute_id, lecture_id)`
- `(institute_id, marked_by)`

The session represents the attendance event, not an individual student's attendance.

## 5. academic_student_attendance

Individual student attendance records associated with attendance sessions.

| Column                | Type        | Constraint / Default                 |
| --------------------- | ----------- | ------------------------------------ |
| id                    | UUID        | PK                                   |
| institute_id          | UUID        | FK → institutes.id                   |
| attendance_session_id | UUID        | FK → academic_attendance_sessions.id |
| batch_assignment_id   | UUID        | FK → student_batch_assignments.id    |
| status                | TEXT        |                                      |
| remarks               | TEXT        | Nullable                             |
| marked_by             | UUID        | FK → institute_members.id            |
| marked_at             | TIMESTAMPTZ | Default: now()                       |
| updated_at            | TIMESTAMPTZ |                                      |

**Statuses:** `present`, `absent`, `late`, `excused`.

**Constraints:**

- UQ `(institute_id, id)`.
- UQ `(attendance_session_id, batch_assignment_id)`.
- All related entities must belong to the same institute.
- Batch assignment must correspond to the attendance session's batch.
- Batch assignment must be effective at the applicable attendance date.
- Prevent duplicate attendance for the same enrollment within one session.
- Finalized attendance corrections require authorization and audit history.
- Historical attendance must survive student transfers.
- Missing attendance records must not automatically represent absence.

**Indexes:**

- `(institute_id, attendance_session_id)`
- `(institute_id, batch_assignment_id)`
- `(institute_id, attendance_session_id, status)`

Student and enrollment information derives through `student_batch_assignments`.

These batch and lecture attendance tables remain distinct from institute reception visit rows. A successful reception scanner operation records one selected lecture mark and its applicable daily assignment in the same transaction under `DEC-2026-040`; absent reception visits do not determine academic absence. Existing daily marks are not overwritten and finalized sessions remain protected.

### Attendance implementation (BE-05, BE-08)

Migration `20261216200010_be05_lecture_attendance.sql` materializes the `academic_attendance_sessions` and `academic_student_attendance` logical specifications. Forward migration `20261216200011_be07_attendance_history_integrity.sql` repairs authenticated session/history projections and permits valid effective-date boundary changes while preserving finalized participation. Together they enforce one lecture session per lecture, one daily session per institute/batch/date, one mark per effective-dated batch assignment per session, tenant-scoped composite foreign keys, branch-aware RLS, and protected transaction RPC writes. Daily attendance is exposed by BE-08 through the same tables and module.

The migration adds `academic_attendance_events` as append-only, purpose-specific history for session creation, marks, corrections, finalization, reopening, and lecture cancellation. Event rows retain before/after snapshots and require correction/reopen reasons. Rescheduling a lecture with an unmarked draft session updates its attendance date; rescheduling after marks or finalization is rejected. Lecture cancellation cancels only draft lecture sessions. See [Lecture Attendance](../features/lecture-attendance.md) and [Daily Attendance](../features/daily-attendance.md) for mode-specific lifecycle and API behavior.

Migration `20261216200024_be04_be05_be08_unified_lecture_attendance.sql` adds idempotency and append-only fee approval/denial event types, a transactional lecture-and-daily write path in the reception RPC, per-enrollment fee eligibility checks, and receptionist read access to academic attendance. Professors retain attendance read access and lose default attendance management. Migration `20261216200025_be04_be05_be08_unified_attendance_audit_locking.sql` refines installment locking and audit immutability. Fee approval events store the actor, reason, selected student/enrollment/lecture, and overdue ledger snapshot; they do not mutate finance rows. Migration `20261216200026_be04_fee_decision_idempotency_lock.sql` serializes concurrent retries that use the same idempotency key. Migration `20261216200027_be04_reception_attendance_read_permission.sql` grants attendance read access to the existing receptionist role. Migration `20261216200028_be04_unified_attendance_rpc_cleanup.sql` removes unused RPC variables without changing behavior.

### Attendance calculation

Calculate attendance using eligible finalized sessions and applicable student attendance records.

Daily and lecture attendance must be reported separately unless an approved calculation policy defines their combined interpretation.

BE-05 and BE-08 apply the approved formula `(present + late) / (present + late + absent)` to their own finalized attendance type. Excused marks are excluded and a zero denominator yields null. Daily and lecture totals remain separate; reception visits are excluded from both.

## 6. academic_materials

Reusable academic learning resources.

| Column        | Type        | Constraint / Default                |
| ------------- | ----------- | ----------------------------------- |
| id            | UUID        | PK                                  |
| institute_id  | UUID        | FK → institutes.id                  |
| subject_id    | UUID        | Nullable, FK → academic_subjects.id |
| title         | TEXT        |                                     |
| description   | TEXT        | Nullable                            |
| resource_type | TEXT        |                                     |
| file_id       | UUID        | Nullable, FK → shared_files.id      |
| external_url  | TEXT        | Nullable                            |
| status        | TEXT        | Default: draft                      |
| published_at  | TIMESTAMPTZ | Nullable                            |
| created_by    | UUID        | FK → institute_members.id           |
| created_at    | TIMESTAMPTZ |                                     |
| updated_at    | TIMESTAMPTZ |                                     |

**Resource types:** `document`, `image`, `external_link`, `video_link`.

**Statuses:** `draft`, `published`, `archived`. Unpublishing returns a material to `draft`; archiving is terminal. Hard deletion is not exposed.

**Constraints:**

- UQ `(institute_id, id)`.
- All tenant-owned references must belong to the same institute.
- Exactly one of `file_id` or `external_url` must be populated.
- File-based resource types require an eligible file.
- Link-based resource types require a validated external URL.
- Published materials require `published_at`.
- Publication requires at least one valid audience target.
- Private files must remain protected.
- Native video hosting is outside the initial scope.
- File references must be available, private, and owned by the same institute. APIs must not expose storage keys.

**Indexes:**

- `(institute_id, status, published_at)`
- `(institute_id, subject_id)`
- `(institute_id, created_by)`
- `(institute_id, file_id)`

Each material represents one resource. Multiple resources may be distributed to the same audience without duplicating their underlying files.

## 7. academic_material_targets

Audience relationships for academic learning materials.

| Column       | Type | Constraint                         |
| ------------ | ---- | ---------------------------------- |
| id           | UUID | PK                                 |
| institute_id | UUID | FK → institutes.id                 |
| material_id  | UUID | FK → academic_materials.id         |
| course_id    | UUID | Nullable, FK → academic_courses.id |
| batch_id     | UUID | Nullable, FK → academic_batches.id |

**Constraints:**

- UQ `(institute_id, id)`.
- Exactly one of `course_id` or `batch_id` must be populated.
- Material and target must belong to the same institute.
- Prevent duplicate material-course and material-batch associations.
- Material subject must be compatible with the targeted course or batch where applicable.
- Audience assignments require appropriate academic and branch authorization.

**Uniqueness:**

- Partial UQ `(material_id, course_id)` WHERE `course_id IS NOT NULL`.
- Partial UQ `(material_id, batch_id)` WHERE `batch_id IS NOT NULL`.

**Indexes:**

- `(institute_id, material_id)`
- `(institute_id, course_id)`
- `(institute_id, batch_id)`

Students receive material access through applicable authorized enrollments and batch participation.

Overlapping targets must not cause duplicate material listings.

**BE-09 implementation:** Migrations `20261216200013` and `20261216200014` implement these tables with tenant-aware composite foreign keys, RLS, indexed course/batch targets, and authenticated transactional material lifecycle/target RPCs. Current access requires an active profile and enrollment; batch targets additionally require a currently effective batch assignment. Professors are restricted to active assigned batches. Student lookup requires CRM enrollment read scope; student self-service awaits the separate Student Portal authentication slice.

**Storage limitation:** `shared_files` remains metadata-only. BE-09 accepts references to available private file rows but does not upload file bytes or issue signed download URLs. Provider, private upload/download flow, MIME allowlist, and file/storage limits remain unresolved and block binary transfer endpoints. External HTTPS links work now; hosted video remains excluded.

## 8. academic_assignments

Academic assignments and homework definitions.

| Column          | Type         | Constraint / Default                |
| --------------- | ------------ | ----------------------------------- |
| id              | UUID         | PK                                  |
| institute_id    | UUID         | FK → institutes.id                  |
| subject_id      | UUID         | Nullable, FK → academic_subjects.id |
| title           | TEXT         |                                     |
| description     | TEXT         | Nullable                            |
| attachments     | JSONB        | Default: []                         |
| submission_mode | TEXT         |                                     |
| max_marks       | NUMERIC(8,2) | Nullable                            |
| due_at          | TIMESTAMPTZ  |                                     |
| status          | TEXT         | Default: draft                      |
| published_at    | TIMESTAMPTZ  | Nullable                            |
| created_by      | UUID         | FK → institute_members.id           |
| created_at      | TIMESTAMPTZ  |                                     |
| updated_at      | TIMESTAMPTZ  |                                     |

**Submission modes:** `online`, `offline`, `either`.

**Proposed statuses:** `draft`, `published`, `closed`, `cancelled`, `archived`.

**Constraints:**

- UQ `(institute_id, id)`.
- Subject and responsible member must belong to the same institute.
- `max_marks > 0` when provided.
- Null maximum marks represents an ungraded assignment.
- Published assignments require `published_at`.
- Publication requires at least one valid audience target.
- Attachments require validated file references and ownership.
- Deadline and published-content changes must follow approved policies.
- Preserve applicable historical eligibility and submissions.

### Attachment structure

Illustrative JSONB structure:

```json
[
  {
    "file_id": "FILE_UUID",
    "name": "Assignment Instructions"
  }
]
```

Attachments reuse shared file infrastructure.

**Indexes:**

- `(institute_id, status, due_at)`
- `(institute_id, subject_id)`
- `(institute_id, created_by)`
- `(institute_id, published_at)`

## 9. academic_assignment_targets

Assignment audience relationships.

| Column        | Type | Constraint                            |
| ------------- | ---- | ------------------------------------- |
| id            | UUID | PK                                    |
| institute_id  | UUID | FK → institutes.id                    |
| assignment_id | UUID | FK → academic_assignments.id          |
| batch_id      | UUID | Nullable, FK → academic_batches.id    |
| enrollment_id | UUID | Nullable, FK → student_enrollments.id |

**Constraints:**

- UQ `(institute_id, id)`.
- Exactly one of `batch_id` or `enrollment_id` must be populated.
- Assignment and target must belong to the same institute.
- Prevent duplicate audience relationships.
- Subject must be compatible with the targeted course where applicable.
- Target assignments must respect authorized academic and branch scope.
- Preserve historical assignment eligibility after student transfers.

**Uniqueness:**

- Partial UQ `(assignment_id, batch_id)` WHERE `batch_id IS NOT NULL`.
- Partial UQ `(assignment_id, enrollment_id)` WHERE `enrollment_id IS NOT NULL`.

**Indexes:**

- `(institute_id, assignment_id)`
- `(institute_id, batch_id)`
- `(institute_id, enrollment_id)`

### Historical eligibility

- Batch targets establish eligibility using effective batch membership at assignment publication.
- Explicit enrollment targets support individual assignment distribution and authorized late joiners.
- Overlapping targets must not duplicate assignment eligibility.
- Historical assignment eligibility must not depend solely on current batch membership.

If effective-dated membership cannot reliably reconstruct the publication audience, propose an approved recipient snapshot mechanism before implementation.

Do not introduce an additional recipient table without approval.

## 10. academic_student_assignment_submissions

Student-specific assignment submissions and evaluation information.

| Column              | Type         | Constraint / Default                        |
| ------------------- | ------------ | ------------------------------------------- |
| id                  | UUID         | PK                                          |
| institute_id        | UUID         | FK → institutes.id                          |
| assignment_id       | UUID         | FK → academic_assignments.id                |
| enrollment_id       | UUID         | FK → student_enrollments.id                 |
| batch_assignment_id | UUID         | Nullable, FK → student_batch_assignments.id |
| submission_text     | TEXT         | Nullable                                    |
| attachments         | JSONB        | Default: []                                 |
| submission_type     | TEXT         |                                             |
| status              | TEXT         |                                             |
| submitted_at        | TIMESTAMPTZ  |                                             |
| marks_obtained      | NUMERIC(8,2) | Nullable                                    |
| feedback            | TEXT         | Nullable                                    |
| evaluated_by        | UUID         | Nullable, FK → institute_members.id         |
| evaluated_at        | TIMESTAMPTZ  | Nullable                                    |
| created_at          | TIMESTAMPTZ  |                                             |
| updated_at          | TIMESTAMPTZ  |                                             |

**Submission types:** `online`, `offline`.

**Proposed statuses:** `submitted`, `evaluated`, `returned`.

**Constraints:**

- UQ `(institute_id, id)`.
- UQ `(assignment_id, enrollment_id)`.
- All related entities must belong to the same institute.
- Enrollment must be eligible for the assignment.
- Historical batch assignment must belong to the specified enrollment when provided.
- Submission type must be compatible with the assignment's submission mode.
- Online submissions require valid submission text or attachments.
- Offline submissions may be recorded without electronic content.
- Attachments require validated file references and access eligibility.
- Marks must be nonnegative and cannot exceed the assignment's maximum marks.
- Ungraded assignments must not contain numeric marks.
- Completed evaluation requires an authorized evaluator and evaluation timestamp.
- Preserve applicable historical submission and evaluation information.

**Indexes:**

- `(institute_id, assignment_id, status)`
- `(institute_id, enrollment_id)`
- `(institute_id, batch_assignment_id)`
- `(institute_id, submitted_at)`
- `(institute_id, evaluated_by)`

### Submission behavior

- Maintain one logical submission per assignment and enrollment.
- Missing submission records represent work not yet submitted.
- Late submission status derives from `submitted_at` and the applicable deadline.
- A zero-mark submission is distinct from a missing submission.
- BE-10 permits a returned submission to be resubmitted into the same logical row; the prior attempt is overwritten.
- BE-10 evaluation corrections update the same row; no evaluation version history is stored.
- Batch-target eligibility is resolved using effective-dated membership at the institute-local publication date. Direct enrollment targets support active/on-hold enrollments and overlapping targets are deduplicated.
- Deadlines are absolute timestamps. Late work is accepted while the assignment remains published; closing the assignment stops further submission writes.
- **BE-10 implementation:** Migrations `20261216200015`–`20261216200021` implement the three specified tables, tenant-aware FKs, constraints, indexes, branch-aware RLS, permissions, authenticated transaction RPCs, publication-time audience checks, professor teaching scope, and CRM assignment/submission/evaluation APIs. Student self-service writes are deferred until Student Portal authentication exists. Existing private file metadata references are validated; binary upload/download remains unavailable.

## 11. academic_exams

Examination definitions and result publication lifecycle.

| Column               | Type        | Constraint / Default                |
| -------------------- | ----------- | ----------------------------------- |
| id                   | UUID        | PK                                  |
| institute_id         | UUID        | FK → institutes.id                  |
| name                 | TEXT        |                                     |
| description          | TEXT        | Nullable                            |
| exam_type            | TEXT        |                                     |
| start_date           | DATE        |                                     |
| end_date             | DATE        |                                     |
| status               | TEXT        | Default: draft                      |
| results_published_at | TIMESTAMPTZ | Nullable                            |
| results_published_by | UUID        | Nullable, FK → institute_members.id |
| created_by           | UUID        | FK → institute_members.id           |
| scheduled_at         | TIMESTAMPTZ | Nullable                            |
| scheduled_by         | UUID        | Nullable, FK → institute_members.id |
| started_at           | TIMESTAMPTZ | Nullable                            |
| started_by           | UUID        | Nullable, FK → institute_members.id |
| completed_at         | TIMESTAMPTZ | Nullable                            |
| completed_by         | UUID        | Nullable, FK → institute_members.id |
| cancelled_at         | TIMESTAMPTZ | Nullable                            |
| cancelled_by         | UUID        | Nullable, FK → institute_members.id |
| cancellation_reason  | TEXT        | Nullable                            |
| created_at           | TIMESTAMPTZ |                                     |
| updated_at           | TIMESTAMPTZ |                                     |

**Statuses:** `draft`, `scheduled`, `in_progress`, `completed`, `cancelled` (`DEC-2026-041`).

**Exam types:** `unit_test`, `monthly_test`, `mock_test`, `midterm`, `final`, `other` (`DEC-2026-041`).

**Constraints:**

- UQ `(institute_id, id)`.
- Responsible members must belong to the same institute.
- `end_date >= start_date`.
- Scheduled examinations require at least one paper with a complete schedule and participating batches.
- Result publication requires an eligible completed examination.
- Published results require publication timestamp and responsible member.
- Cancelled examinations must not expose results as valid published outcomes.
- Preserve historical examination records.

**Lifecycle:** `draft -> scheduled|cancelled`, `scheduled -> in_progress|cancelled`, and `in_progress -> completed|cancelled`. `completed` and `cancelled` are terminal. Exam metadata, batches, and papers are immutable after scheduling. Exams cannot be deleted or archived. Results and publication are managed in BE-12.

### Publication state

Examination operational status and result publication are independent concerns.

Result publication derives from the authorized publication operation and corresponding publication metadata.

Do not introduce a conflicting independent publication status without an approved requirement.

**Indexes:**

- `(institute_id, status, start_date)`
- `(institute_id, exam_type, start_date)`
- `(institute_id, results_published_at)`
- `(institute_id, created_by)`

## 12. academic_exam_subjects

Individual examination papers and assessment configuration.

| Column        | Type         | Constraint / Default                |
| ------------- | ------------ | ----------------------------------- |
| id            | UUID         | PK                                  |
| institute_id  | UUID         | FK → institutes.id                  |
| exam_id       | UUID         | FK → academic_exams.id              |
| subject_id    | UUID         | Nullable, FK → academic_subjects.id |
| title         | TEXT         |                                     |
| max_marks     | NUMERIC(8,2) |                                     |
| passing_marks | NUMERIC(8,2) | Nullable                            |
| starts_at     | TIMESTAMPTZ  | Nullable                            |
| ends_at       | TIMESTAMPTZ  | Nullable                            |
| instructions  | TEXT         | Nullable                            |
| sort_order    | INTEGER      | Default: 0                          |
| created_at    | TIMESTAMPTZ  |                                     |
| updated_at    | TIMESTAMPTZ  |                                     |

**Constraints:**

- UQ `(institute_id, id)`.
- Examination and optional subject must belong to the same institute.
- `max_marks > 0`.
- `passing_marks >= 0` when provided.
- Passing marks cannot exceed maximum marks.
- Start and end timestamps must either both exist or both be null.
- `ends_at > starts_at` when scheduled.
- Scheduled paper dates must correspond to the examination period in institute-local time.
- Eligibility is snapshotted per paper when the examination is scheduled, using the participating batch assignment effective on that paper's institute-local date.
- `sort_order >= 0`.
- Subject must be compatible with participating courses.
- A paper subject must be associated with each participating batch's course.
- Preserve assessment configurations after results are published.

**Indexes:**

- `(institute_id, exam_id, sort_order)`
- `(institute_id, subject_id)`
- `(institute_id, starts_at)`

Subject association remains optional for examinations that do not use formal academic subject definitions.

Each record represents one examination paper. Multiple papers may reference the same subject when appropriate.

## 13. academic_exam_batches

Participating batch relationships for examinations.

| Column       | Type | Constraint               |
| ------------ | ---- | ------------------------ |
| institute_id | UUID | FK → institutes.id       |
| exam_id      | UUID | FK → academic_exams.id   |
| batch_id     | UUID | FK → academic_batches.id |

**Primary key:** `(exam_id, batch_id)`.

**Constraints:**

- Examination and batch must belong to the specified institute.
- Prevent duplicate batch participation.
- Participating batches must be compatible with the examination's papers.
- Assignment requires appropriate branch and academic authorization.
- Multiple batches may share one examination configuration.
- Participating batch changes must preserve established examination rosters and results.
- Batch participation is mutable only while the examination is a draft.

**Indexes:**

- `(institute_id, exam_id)`
- `(institute_id, batch_id)`

Use separate examinations when participating batches require substantially different paper configurations or schedules.

## 14. academic_student_exam_results

Expected examination participation and individual paper results.

| Column              | Type         | Constraint / Default                |
| ------------------- | ------------ | ----------------------------------- |
| id                  | UUID         | PK                                  |
| institute_id        | UUID         | FK → institutes.id                  |
| exam_subject_id     | UUID         | FK → academic_exam_subjects.id      |
| enrollment_id       | UUID         | FK → student_enrollments.id         |
| batch_assignment_id | UUID         | FK → student_batch_assignments.id   |
| marks_obtained      | NUMERIC(8,2) | Nullable                            |
| attendance_status   | TEXT         | Default: pending                    |
| remarks             | TEXT         | Nullable                            |
| entered_by          | UUID         | Nullable, FK → institute_members.id |
| reviewed_by         | UUID         | Nullable, FK → institute_members.id |
| reviewed_at         | TIMESTAMPTZ  | Nullable                            |
| created_at          | TIMESTAMPTZ  |                                     |
| updated_at          | TIMESTAMPTZ  |                                     |

**Attendance statuses:** `pending`, `present`, `absent`, `excused`.

**Constraints:**

- UQ `(institute_id, id)`.
- UQ `(exam_subject_id, enrollment_id)`.
- All related entities must belong to the same institute.
- Historical batch assignment must belong to the specified enrollment.
- Historical batch must be eligible for the applicable examination.
- Expected results must reference the established examination roster.
- Marks must be nonnegative and cannot exceed the paper's maximum marks.
- Pending, absent and excused results must not contain awarded marks.
- A present result may remain ungraded until marks are recorded.
- Entered results require an authorized responsible member.
- Reviewed results require reviewer identity and timestamp.
- Preserve historical results when students transfer batches.
- Published result corrections require explicit authorization and audit history.

**Indexes:**

- `(institute_id, exam_subject_id)`
- `(institute_id, enrollment_id)`
- `(institute_id, batch_assignment_id)`
- `(institute_id, exam_subject_id, attendance_status)`
- `(institute_id, reviewed_at)`

### Examination participation

Create expected result records when establishing the examination roster.

Expected records may remain pending until examination attendance and marks are recorded.

The `enrollment_id` reference and paper-level uniqueness prevent duplicate results for the same enrollment following batch transfers.

Do not reconstruct historical examination participation solely from current batch membership.

BE-11 creates pending roster rows atomically when scheduling. Each enrollment appears once per paper, with its effective batch assignment retained on the row. BE-12 (`DEC-2026-042`, migration `20261216200031`) keeps the roster strictly frozen, adds the append-only `academic_exam_result_events` audit table (`marks_entered`, `reviewed`, `corrected`, `published`), protects result identity columns, registers admin-only `academic.exams.publish`/`academic.exams.correct`, and executes marks entry, optional review, exam-wide publication, and reasoned post-publication corrections through `public.manage_academic_exam_results`.

### Result interpretation

- Pending: examination participation or grading remains unresolved.
- Present with null marks: attended but not yet graded.
- Present with zero marks: valid assessed result of zero.
- Absent: student did not attend.
- Excused: authorized absence.

## 15. Academic Calculations

Calculate academic metrics from authoritative records.

| Metric                    | Source                                                    |
| ------------------------- | --------------------------------------------------------- |
| Daily attendance          | Finalized daily attendance sessions and student records   |
| Lecture attendance        | Finalized lecture attendance sessions and student records |
| Eligible assignment count | Approved historical assignment audiences                  |
| Submitted assignments     | Valid enrollment-specific submissions                     |
| Evaluated assignments     | Completed assignment evaluations                          |
| Late submissions          | Submission timestamp and applicable deadline              |
| Examination total marks   | Applicable examination paper marks                        |
| Maximum examination marks | Eligible examination paper configurations                 |
| Academic percentage       | Obtained marks relative to applicable maximum marks       |
| Pass or fail              | Approved paper and examination assessment rules           |
| Rank                      | Approved examination comparison policy                    |

Do not independently persist calculated totals, attendance percentages, examination percentages or rankings as authoritative data.

Published report cards may require historical document snapshots under an approved issuance policy.

## 16. Relationship Summary

| Parent                       | Child                                   | Cardinality   |
| ---------------------------- | --------------------------------------- | ------------- |
| academic_batches             | academic_timetables                     | 1:N           |
| academic_timetables          | academic_lectures                       | 1:N, optional |
| academic_batches             | academic_lectures                       | 1:N           |
| institute_professors         | academic_lectures                       | 1:N           |
| institute_classrooms         | academic_lectures                       | 1:N, optional |
| institutes                   | academic_holidays                       | 1:N           |
| academic_batches             | academic_attendance_sessions            | 1:N           |
| academic_lectures            | academic_attendance_sessions            | 1:0..1        |
| academic_attendance_sessions | academic_student_attendance             | 1:N           |
| student_batch_assignments    | academic_student_attendance             | 1:N           |
| academic_materials           | academic_material_targets               | 1:N           |
| academic_assignments         | academic_assignment_targets             | 1:N           |
| academic_assignments         | academic_student_assignment_submissions | 1:N           |
| student_enrollments          | academic_student_assignment_submissions | 1:N           |
| academic_exams               | academic_exam_subjects                  | 1:N           |
| academic_exams               | academic_batches                        | M:N           |
| academic_exam_subjects       | academic_student_exam_results           | 1:N           |
| student_enrollments          | academic_student_exam_results           | 1:N           |
| student_batch_assignments    | academic_student_exam_results           | 1:N           |
| shared_files                 | academic_materials                      | 1:N, optional |

## 17. Transactional Invariants

### Timetable creation and modification

- Validate batch, professor, subject and classroom relationships.
- Validate effective dates and recurring scheduling conflicts.
- Protect concurrent scheduling operations.
- Reconcile affected future lecture occurrences according to approved policies.
- Preserve completed lecture history.

### Lecture generation

- Generate occurrences from eligible recurring schedules.
- Respect institute-local dates and applicable holidays.
- Preserve unique originating occurrence identity.
- Prevent duplicate occurrences during retries.
- Validate resource scheduling conflicts.

### Lecture rescheduling and substitution

- Validate operational authority.
- Validate replacement professor and classroom eligibility.
- Prevent conflicting resource allocations.
- Preserve original occurrence information.
- Record significant scheduling changes through audit history.
- Record applicable notification events.

### Attendance marking and finalization

- Validate the attendance session and eligible batch roster.
- Prevent duplicate student attendance records.
- Preserve historical batch assignment relationships.
- Resolve unmarked eligible students according to approved finalization policy.
- Finalize attendance with responsible actor and timestamp.
- Record applicable absence notification events.
- Preserve audit history for authorized corrections.

### Material and assignment publication

- Validate content, attachments and audience relationships.
- Validate subject and course compatibility.
- Establish applicable historical assignment eligibility.
- Publish content and record business events atomically.
- Prevent unauthorized recipients from accessing published content.

### Assignment submission and evaluation

- Validate enrollment eligibility.
- Validate submission mode, applicable deadline and attachments.
- Prevent duplicate logical submissions.
- Validate marks against the applicable grading configuration.
- Preserve evaluation information and relevant audit history.

### Examination roster establishment

- Validate participating batches and examination papers.
- Determine eligible enrollments and historical batch assignments.
- Establish expected result records.
- Prevent duplicate paper results for the same enrollment.
- Preserve participation after subsequent transfers.

### Examination result publication

- Validate examination completion and applicable result review requirements.
- Validate expected roster completeness.
- Prevent publication of unresolved results unless explicitly permitted.
- Record publication timestamp and responsible member.
- Record applicable notification events.
- Preserve authorization boundaries during publication.

### Published result correction

- Require appropriate correction authority.
- Preserve previous values through approved audit or revision mechanisms.
- Reconcile affected academic reports.
- Apply approved republication and notification policies.

## 18. Tenant and Branch Isolation

All fourteen tables are tenant-owned.

- Enforce tenant-aware composite foreign keys and applicable RLS policies.
- Batch and lecture access must respect authorized branch scope.
- Professor teaching assignments grant only applicable academic access.
- Teaching assignments must not implicitly grant administrative permissions.
- Material and assignment access requires valid audience eligibility.
- Students may submit work only for their own authorized enrollments.
- Students may access only their own eligible attendance and examination results.
- Draft materials, assignments and unpublished examination results must remain restricted.
- Historical academic access must remain consistent after branch and batch transfers.
- Shared file access requires applicable resource authorization.

## 19. Migration Dependency Order

Requires:

- Foundation schema.
- Academic structure schema.
- Student lifecycle schema.
- Shared file infrastructure.

Within this domain:

1. `academic_timetables`
2. `academic_lectures`
3. `academic_holidays`
4. `academic_attendance_sessions`
5. `academic_student_attendance`
6. `academic_materials`
7. `academic_material_targets`
8. `academic_assignments`
9. `academic_assignment_targets`
10. `academic_student_assignment_submissions`
11. `academic_exams`
12. `academic_exam_subjects`
13. `academic_exam_batches`
14. `academic_student_exam_results`

Apply required foreign keys, uniqueness constraints, temporal constraints, indexes and RLS policies.

## 20. Pending Implementation Decisions

- Material access after enrollment completion or batch transfer.
- Historical assignment audience reconstruction.
- Assignment deadline changes and late submission handling.
- Assignment resubmission and evaluation revision history.
- Attachment reference validation and lifecycle management.
- Examination roster correction after scheduling.
- Examination review and publication completeness requirements.
- Published result correction and republication.
- Academic percentage, pass/fail and ranking calculations.
- Historical report card snapshots and issuance.

The enrollment-level examination result reference and uniqueness constraint consolidate the approved final architecture review.

Open decisions listed here apply only to the remaining assignment, examination-result, and reporting work. BE-11 examination types, lifecycle, eligibility snapshot, subject compatibility, and authorization are resolved in `DEC-2026-041`. BE-01 scheduling and BE-05 attendance rules are approved in `DEC-2026-029` and `DEC-2026-033`.

## 21. Student Achievements (BE-19)

Migration `20261217200010_be19_student_achievements.sql` adds tenant-owned `student_achievements`, `student_achievement_consents`, and append-only `student_achievement_events`. Achievements reference BE-18 finalized ranking entries and existing reward awards; they do not copy academic scores into a second source of truth. Current finalized result snapshots may create rank 1–3 recognition, and confirmed/distributed awards create reward recognition. Practice examinations are excluded. Migration `20261217200011_be19_achievement_consent_evidence_hardening.sql` requires guardian evidence to reference a verified document backed by a private, available, non-deleted file.

Generated recognition is private and verified. Approval, consent, and publication are distinct. Publication requires current ranking/result state, approval, active consent for every displayed field, and valid optional dates. Withdrawn consent, ranking supersession, and exam cancellation remove or invalidate public display while preserving event history and reward records. Public reads use a sanitized allowlisted snapshot and recheck current eligibility. Student photos are not publishable until revocable public storage access exists. RLS and RPC permission checks are tenant scoped; no remote migration has been applied.
