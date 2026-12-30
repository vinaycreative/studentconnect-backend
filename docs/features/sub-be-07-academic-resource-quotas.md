# SUB-BE-07 — Academic Resource Quota Enforcement

- **Status:** Implemented; local migration and focused integration verification passed
- **Branch:** `feat/sub-be-07-academic-resource-quotas`
- **Policy authority:** [Approved subscription specification](sub-be-01-approved-subscription-specification.md)
- **Migration:** `supabase/migrations/20261230130000_sub_be_07_academic_resource_quotas.sql` (applied locally without reset)

## Approved plan limits

All limits below are institute-scoped numeric entitlements (`feature_type = 'limit'`, `entitlement_scope = 'institute'`). `null` represents unlimited capacity (`is_enabled = true`).

| Resource | Entitlement key | Counted statuses | Trial (30d) | Starter | Growth | Professional |
|---|---|---|---:|---:|---:|---:|
| Academic sessions | `academic_sessions.limit` | `upcoming`, `active`, `completed` | 10 | 20 | 30 | 40 |
| Courses | `courses.limit` | `active` | 3 | Unlimited | Unlimited | Unlimited |
| Subjects | `subjects.limit` | `active` | 3 | Unlimited | Unlimited | Unlimited |
| Batches | `batches.limit` | `upcoming`, `active` | 1 | 10 | Unlimited | Unlimited |
| Classrooms | `classrooms.limit` | `active` | 1 | 10 | Unlimited | Unlimited |
| Assignments | `assignments.limit` | `draft`, `published` | 5 | Unlimited | Unlimited | Unlimited |
| Examinations | `examinations.limit` | `draft`, `scheduled`, `in_progress` | 1 | Unlimited | Unlimited | Unlimited |

## Architecture & authoritative counting rules

- **Sessions (`academic_sessions`):** Institute-wide. `upcoming`, `active`, and `completed` consume quota; `archived` does not.
- **Courses (`academic_courses`):** Institute-wide. Only `active` courses consume quota. `academic_course_branches`, `academic_course_subjects`, enrollments, and batches do not multiply usage.
- **Subjects (`academic_subjects`):** Reusable institute-wide definitions (not per-course). Only `active` subjects consume quota. `academic_course_subjects` and professor assignments do not multiply usage.
- **Batches (`academic_batches`):** Institute-wide across all branches, courses, and sessions. `upcoming` and `active` consume quota; `completed`, `cancelled`, and `archived` do not. Student batch allocations and transfers do not consume batch quota.
- **Classrooms (`institute_classrooms`):** Institute-wide across all branches. Only `active` classrooms consume quota. Timetables and lectures do not consume classroom quota.
- **Assignments (`academic_assignments`):** Institute-wide. `draft` and `published` consume quota (preventing draft bypass); `closed`, `cancelled`, and `archived` do not. Targets, submissions, attachments, and grades do not consume assignment quota.
- **Examinations (`academic_exams`):** Institute-wide (no `archived` status in table constraint). `draft`, `scheduled`, and `in_progress` consume quota (preventing draft bypass); `completed` and `cancelled` do not. Papers, batches, questions, attempts, and results do not consume examination quota.

## Shared enforcement & concurrency

- One shared `SECURITY DEFINER` trigger function `private.enforce_academic_resource_entitlement_limit()` is parameterized with `(feature_key, counted_status_1, ...)` and attached to all 7 tables (`BEFORE INSERT OR UPDATE OF status, institute_id`).
- Calls existing `private.lock_and_assert_institute_limit(new.institute_id, v_feature_key, 1)` (`FOR UPDATE` on `public.institutes`). Status-neutral updates skip the quota check.
- No academic RPC acquires a `FOR SHARE` lock on `public.institutes` prior to the trigger, so concurrent inserts/reactivations serialize cleanly without lock-upgrade deadlocks.
- `src/modules/academic/academic.helper.ts` maps `ENTITLEMENT_LIMIT_EXCEEDED` to HTTP `403` (`ENTITLEMENT_LIMIT_EXCEEDED`).

## Usage API integration

- `GET /v1/institutes/:instituteId/usage` reads `private.build_institute_entitlement_snapshot`, now including all 7 academic keys alongside `branches.limit`, `employees.limit`, `professors.limit`, `custom_roles.limit`, and `students.limit`.
- `GET /v1/subscriptions/usage` reports matching active/counted totals per owned institute.
- Existing over-quota data is never automatically deleted or archived; counts remain visible with `exceeded: true` and `remaining: 0`.

## Unaffected operations

Batch transfers, professor assignments, timetable management, lecture generation, attendance recording, assignment submissions/grading, examination attempts/grading/results, and academic reporting do not trigger academic resource quota checks.

## Product confirmations noted

Current counting rules prevent draft/`upcoming` quota bypass while releasing capacity on inactive/archived/terminal statuses. Product may confirm whether:
1. `completed` academic sessions should continue consuming quota (currently counted: `upcoming`, `active`, `completed`; excluded: `archived`).
2. `completed` batches, `closed` assignments, and `completed` examinations should release capacity (currently excluded) or count historically.
