# BE-11 — Examinations & Exam Scheduling

- **Status:** Implemented; locally verified
- **Branch:** `feat/be-11-exam-hardening`

## Goal & scope

- Manage institute examinations shared by participating batches and their scheduled papers.
- Expose historical student eligibility through the roster created when an examination is scheduled.
- Excludes result entry, grading, publication, report cards, and portal access (BE-12/BE-13).

## Approved rules

- Exam types: `unit_test`, `monthly_test`, `mock_test`, `midterm`, `final`, `other`.
- States: `draft`, `scheduled`, `in_progress`, `completed`, `cancelled`.
- Transitions: `draft -> scheduled|cancelled`, `scheduled -> in_progress|cancelled`, `in_progress -> completed|cancelled`; completed and cancelled are terminal.
- Scheduling requires participating batches and papers. After scheduling, metadata, batch participants, and papers are immutable. No delete/archive operation.
- Scheduling snapshots active/on-hold enrollments and their effective batch assignments into `academic_student_exam_results` per paper, using the paper's institute-local date. The snapshot is preserved after transfers.
- Each selected paper subject must be linked to every participating batch's course. Courses are derived from the participating batches.
- `academic.exams.read/manage`: administrator manages; professor manages only examinations whose participating batches they teach; receptionist, accountant, and counselor receive read access, subject to branch scope.
- No overlapping-exam, lecture, holiday, or invigilator conflict policy is introduced.

## Implementation checkpoints

- [x] Migration, permissions, tenant-aware relationships, RLS, validation, and transactional exam operations.
- [x] Institute-scoped API with pagination, filtering, lifecycle, batch and paper management, and eligibility preview.
- [x] Integration and unit verification, documentation, and current-state update.
