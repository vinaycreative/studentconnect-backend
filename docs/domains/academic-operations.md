# Academic Operations Domain

**Version:** 1.0
**Status:** Approved business requirements
**Database:** [Academic Operations](../database/05-academic-operations.md)

## Purpose

Manage timetables, lectures, holidays, student attendance, learning materials, assignments, examinations and academic performance.

## 1. Timetable Management

- Support recurring weekly schedules for batches.
- Each schedule identifies the applicable batch, professor, day, time and effective period.
- Subject and classroom associations are optional where not required.
- A batch may have multiple scheduled lectures throughout the week.
- Professors may teach multiple batches and subjects.
- Prevent overlapping schedules involving the same professor, batch or classroom.
- Timetable changes must not overwrite completed lecture history.
- Recurring schedules and actual lecture occurrences have independent lifecycles.
- Timetable states are `active`, `inactive`, and terminal `archived`; active and inactive may transition between one another.
- Timetable edits reconcile only future, unmodified generated lectures. Completed, in-progress, cancelled, manually created, and rescheduled lectures remain unchanged.

## 2. Lecture Management

- Generate individual lecture occurrences from recurring timetables.
- Support additional and one-off lectures.
- Maintain the assigned professor, batch, subject, classroom and scheduled times.
- Support lecture topics and operational notes.
- Allow authorized professor substitutions.
- Support lecture rescheduling and cancellation.
- Preserve original scheduling information and historical changes.
- Prevent conflicting professor, batch and classroom allocations.
- Repeated lecture generation must not create duplicate occurrences.
- Generate a rolling 30-day window on demand, using the institute timezone; exclude past occurrences and matching holidays.
- Serialize scheduling writes per institute and check professor, batch, and classroom overlap within the database transaction.
- A substitute must have an active batch teaching assignment effective on the occurrence date and matching its subject or using a null subject.
- Use the institute's configured IANA timezone to interpret recurring local dates and wall-clock times, then store each occurrence as an absolute timestamp. Skip and report nonexistent spring-forward local times; resolve ambiguous fall-back times to the earlier instant.
- Institute timezone changes apply to future generation only. Existing lecture timestamps remain unchanged, and generated occurrences are idempotent by timetable and local calendar date.

### Lecture lifecycle

- Scheduled
- In progress
- Completed
- Cancelled

Scheduled lectures may start or be cancelled; in-progress lectures may complete or be cancelled. Completed and cancelled lectures are terminal.

Completed lectures must remain historically accurate when future timetable configurations change.

## 3. Holidays

- Support institute-wide and branch-specific holidays.
- Holidays may cover individual dates or date ranges.
- Institute-wide holidays apply to all branches.
- Branch-specific holidays affect only the applicable branch.
- Creating or reassigning a holiday to a branch requires that branch to be active. Existing holiday details may be changed without reassignment after a branch becomes inactive.
- Holiday configuration must be considered during lecture generation and scheduling.
- Changes to holiday configuration must not silently delete historical lectures or attendance.
- Holiday data changes do not rewrite already-generated lectures. BE-02 holiday CRUD uses the existing row shape; deletion removes only holiday configuration and does not edit lectures or attendance.
- A holiday added after generation leaves an existing lecture scheduled; removing a holiday allows a later generation request to create an occurrence previously skipped, if its date is still in the generation window.

## 4. Student Attendance

Support two attendance modes:

- Daily batch attendance.
- Individual lecture attendance.

Institutes may use either or both modes according to their operational requirements.

Reception visits remain institute-level arrival records. Under [Institute Attendance](./institute-attendance.md), each successful reception scan records the selected lecture and applicable daily batch attendance in one transaction. Missing reception visits do not imply an academic absence. A scan never marks a subsequent lecture; overlapping eligible lectures may each be recorded through their own explicit scan.

### Attendance sessions

- Daily attendance represents one attendance session per batch and applicable date.
- Lecture attendance represents attendance for a specific lecture.
- Attendance sessions support draft, finalized and cancelled states.
- Authorized non-professor staff manage attendance. Professors have attendance read access only; receptionists use `institute.attendance.manage` for scanning and manual entry.
- Support individual and bulk attendance marking.
- Attendance must reference eligible historical batch participation.
- Attendance sessions must not be duplicated.

### Attendance statuses

- Present
- Absent
- Late
- Excused

Unmarked students must not automatically be considered absent.

### Attendance finalization and corrections

- Validate the applicable student roster before finalization.
- Finalized attendance remains available for reporting and Student Portal access.
- Authorized staff may correct attendance with appropriate audit history.
- Student transfers must not change previous attendance records.
- Absence notifications must follow communication preferences and attendance finalization rules.

Attendance percentages must derive from eligible attendance records.

Daily and lecture attendance must not be combined in a way that produces misleading attendance percentages.

Daily batch attendance uses one session per batch and institute-local date. The roster is based on effective-dated batch assignments and enrollment start/admission dates. Authorized historical entry is allowed, future dates are rejected, and explicitly requested sessions remain allowed on configured holidays. Professors have attendance read access only. See `DEC-2026-035` and unified reception scanning in `DEC-2026-040`: each card scan marks only its selected lecture and the matching daily batch record in one transaction. Daily and lecture attendance use separate finalized reports; missing marks are not automatically converted into absences, and finalization remains explicit.

Biometric attendance and advanced automated check-in mechanisms are extended features.

## 5. Learning Materials

- Support documents, images and external resource links.
- Materials may optionally reference a subject.
- Distribute materials to selected courses or batches.
- Reuse a single material across multiple eligible audiences.
- Support draft, published and archived materials.
- Students may access only published materials available to their authorized enrollments.
- Reuse centralized file management.
- Private materials must not become publicly accessible through website publication.

Native video hosting and advanced learning management capabilities are outside the initial scope.

BE-09 uses course or batch targets. Subject association describes a resource but does not independently target it. Current access follows active course enrollment or the student's current effective batch assignment. CRM staff can inspect an eligible student's material list; student self-service depends on the separate Student Portal authentication slice. Binary upload/download requires the shared object-storage adapter and private signed-access flow; `shared_files` currently stores metadata only.

## 6. Assignments

- Create assignments with titles, instructions and optional attachments.
- Assignments may optionally reference a subject.
- Target selected batches or individual enrollments.
- Support submission deadlines.
- Support graded and ungraded assignments.
- Support online, offline or combined submission modes.
- Maintain draft and published assignment states.
- Published assignments become available to eligible students.
- Preserve historical eligibility when students transfer batches.
- Authorized staff may explicitly include eligible late joiners.

## 7. Assignment Submissions

- Online submissions may include text and supporting files.
- Authorized staff may record offline submissions.
- Maintain one logical submission per assignment and enrollment.
- Record submission time and applicable submission mode.
- Derive late submission status from the applicable deadline.
- Authorized professors may evaluate submissions.
- Support marks and written feedback.
- Awarded marks must not exceed the configured maximum.
- Students may access their own authorized submissions and available evaluation results.
- Preserve submission and evaluation history where required.

BE-10 applies the assignment lifecycle, publication-time batch eligibility, late-work cutoff, returned resubmission, in-place evaluation correction, and current authentication/storage limits recorded in `DEC-2026-037` and `features/academic-assignments-submissions.md`.

A missing submission is distinct from an evaluated submission receiving zero marks.

## 8. Examinations

- Create examinations for one or multiple participating batches.
- Support examinations containing multiple papers.
- Each paper may optionally reference an academic subject.
- Define maximum marks and optional passing marks for each paper.
- Support paper-specific schedules and instructions.
- Participating batches may share a common examination configuration.
- Use separate examination configurations when schedules or assessment requirements differ substantially.
- Support examination scheduling, cancellation and completion.

Online examination delivery, question banks and automatic grading are extended features.

BE-11 lifecycle, types, batch compatibility, historical roster snapshot, and role access follow `DEC-2026-041`. Examination schedules do not implicitly conflict with lectures or holidays; invigilator availability is not checked because no approved policy exists. Results, marks, and publication are separate BE-12 operations.

## 9. Examination Participation

- Preserve examination participation independently of current batch membership.
- Establish the expected student roster before recording results.
- Associate participation with the applicable enrollment and historical batch assignment.
- Prevent duplicate results for the same enrollment and examination paper.
- Student transfers must not remove previously established examination participation.
- Preserve historical examination eligibility and reporting context.

Expected result records may remain pending until marks or examination attendance are recorded.

## 10. Examination Results

- Support manual and bulk marks entry.
- Record marks independently for each examination paper.
- Distinguish pending results, absence, excused absence and zero marks.
- Marks must remain within the configured valid range.
- Authorized staff may review results before publication.
- Results require explicit publication.
- Unpublished marks must not be visible through the Student Portal.
- Authorized corrections to published results must be audited.
- Preserve historical examination results after batch transfers or enrollment completion.

Examination completion and result publication are separate business operations.

BE-12 (`DEC-2026-042`) enforces marks entry on `in_progress`/`completed` unpublished exams, all-or-nothing bulk entry (max 200 rows), dynamic exact half-up calculation (absent = `0/max` and fail, excused excluded from denominator, pending/ungraded present = incomplete, pass every paper with `passing_marks`, no letter grades), optional review, exam-wide publication on completed complete rosters, and reasoned post-publication corrections logged in append-only `academic_exam_result_events`. Student-facing published result history is CRM-authenticated until `student_auth` exists.

## 11. Academic Performance and Reporting

Support authorized reporting for:

- Daily and lecture attendance.
- Student attendance history.
- Batch attendance summaries.
- Assignment completion and submission status.
- Assignment evaluation results.
- Examination performance.
- Subject-level marks.
- Student academic progress.
- Report cards.

Totals, percentages and applicable rankings must derive from authoritative academic records.

Student performance must retain the correct enrollment, examination and historical batch context.

Report visibility must respect institute, branch and resource authorization.

## 12. Communication

Generate applicable notifications for:

- Lecture rescheduling and cancellation.
- Professor substitutions where relevant.
- Student absence.
- Published learning materials.
- New assignments and deadlines.
- Examination schedules.
- Published examination results.

Communication failures must not invalidate completed academic operations.

## 13. Business Invariants

- Recurring timetables and actual lectures are independent.
- Professor, batch and classroom scheduling conflicts must be prevented.
- Attendance must reference eligible student participation.
- Unmarked attendance is not equivalent to absence.
- Attendance records must not be duplicated.
- Learning materials and assignments require authorized audience access.
- Assignment submissions belong to individual enrollments.
- Examination results must preserve historical participation.
- Published and unpublished examination results have distinct visibility.
- Academic history must survive student transfers and enrollment completion.
- Important academic corrections must be auditable.
- Cross-tenant academic relationships are prohibited.

## 14. Dependencies

- Foundation: institutes, branches, professors and authorization.
- Academic structure: courses, subjects, batches, classrooms and teaching assignments.
- Student lifecycle: student profiles, enrollments and historical batch participation.
- Communication: academic announcements and notifications.
- Shared infrastructure: files, auditing, scheduled operations and background processing.

## 15. Pending Decisions

Lecture attendance lifecycle, roster eligibility, statuses, corrections and historical assignment rules are resolved in `DEC-2026-033`. Daily batch attendance rules are resolved in `DEC-2026-035`; the unified reception-to-lecture-and-daily integration is in `DEC-2026-040`.
- Assignment resubmission and evaluation revision policies.
- Examination roster freezing and eligibility changes.
- Published result correction and republication rules.
- Academic performance calculation and ranking policies.
- Historical report card issuance and revision requirements.

Resolve applicable pending decisions before implementing affected operations. Do not introduce advanced assessment or learning management features without explicit approval.
