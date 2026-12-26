# COM-BE-21 — Academic & Examination Events

## Scope and implementation status

This implementation wires supported academic transitions into the shared outbox and worker. It adds no academic APIs, calculations, or tables. All producers execute in their source PostgreSQL transaction. Worker-created notices are in-app only unless an event explicitly requests an unsupported external channel, in which case the event remains visible as a failed/retryable worker operation.

| Existing operation | Producer boundary | Event | Current result |
|---|---|---|---|
| Finalize attendance session | `manage_academic_lecture_attendance` updates `academic_attendance_sessions` and attendance rows atomically | `attendance.absence_finalized`, one event per absent record | Student notice only if record remains absent, session remains finalized, and lecture is not cancelled |
| Correct finalized attendance | `academic_attendance_events` inserts `student_corrected` in the correction RPC | `attendance.corrected` | Student-specific correction notice; does not replay absence |
| Publish material / assignment; revise assignment deadline; evaluate submission | Existing material, assignment, and submission triggers | `academic.material_published`, `academic.assignment_published`, `academic.assignment_deadline_changed`, `academic.assignment_evaluated` | Migrated from direct Student Portal triggers; legacy event keys retained |
| Reschedule or cancel lecture | Existing `academic_lectures` update | `academic.lecture_rescheduled`, `academic.lecture_cancelled` | Migrated from direct trigger; stale schedule revisions are suppressed; legacy key format retained |
| Create or meaningfully update holiday | `academic_holidays` insert/update | `academic.holiday_changed` | Branch-wide audience is constrained by enrollment branch; removal is not communicated |
| Schedule, revise, cancel examination; publish results | `academic_exams` lifecycle update | `exam.scheduled`, `exam.schedule_changed`, `exam.cancelled`, `exam.results_published` | Migrated from direct exam notifications; recipients come from existing exam roster and result publication state |
| Correct a published result | `academic_exam_result_events` inserts `corrected` | `exam.results_corrected` | Sends a generic notice only to the student whose result changed; no marks or notes in the event |
| Upcoming examination reminder | COM-BE-10 `exam_schedule` reminder policy | `exam.approaching` | Uses the configured `hours_before` value and current published/scheduled exam state |

Event payloads contain only a source marker and revision identity. Outbox keys use operation/aggregate revisions. Event consumers use worker lease and fencing checks, tenant-scoped aggregate reads, current student links, current academic state, the institute event setting, global category/channel settings, and student in-app preferences. Academic notification actions point to existing supported resource types; they do not grant access.

Existing direct academic producers for material publication, assignment publication/deadline/evaluation, lecture changes, examination scheduling/cancellation, and result publication are removed by the additive migration. Existing notification rows, read state, and established event-key formats remain intact. Event-specific policies that are already configured are honored. Where a pre-existing event had no event policy, its in-app student behavior is retained for backward compatibility.

## Explicit policy and implementation gaps

- COM-BE-04 has no lecture reminder category or approved lecture offsets. No lecture reminder producer was added.
- No approved low-attendance threshold, evaluation period, or cooldown exists. Low-attendance alerts remain unimplemented; no percentage was invented.
- Guardian and assigned faculty/staff targets are not connected to these event consumers. Current delivered notices target linked Student Portal accounts only.
- The worker does not create automated external communication requests, resolve external templates, or reserve communication credits. External channel requests fail visibly; no provider sends occur.
- Existing template catalogue entries are not rendered by this in-app consumer. Generic notices avoid publishing marks or restricted details.
- Holiday deletion/removal notifications are not implemented because no removal event behavior was approved.
- Reminder occurrence and event producer logic has local migration/catalog checks and unit coverage, but full real-database rollback, concurrency, recipient, correction-before-dispatch, and authorized academic workflow integration tests remain outstanding.

## Verification

- Local migration `20261227140000_com_be_21_academic_exam_events.sql` applied without resetting local Supabase.
- Worker RPC is executable by `service_role` and not `authenticated`; local trigger and candidate catalog checks passed.
- Focused outbox, scheduler, and worker unit tests passed (18 tests).
- Lint, typecheck, and build passed.
- Database lint completed with existing repository warnings; no COM-BE-21 function warnings were reported.
- No API contract changed and no real communication provider was called.

COM-BE-21 remains in progress until the recipient, external orchestration, reminder policy, and database integration gaps above are completed or explicitly resolved as product decisions.
