# Academic Examinations API (BE-11)

All endpoints are institute scoped under `/v1/institutes/:instituteId`.

## Authorization

- Reads require `academic.exams.read` or `academic.exams.manage`.
- Mutations require an active subscription, `academic.enabled`, and `academic.exams.manage`.
- Administrator manages within authorized branches. Professors manage only exams whose participating batches are all covered by their effective teaching assignments. Receptionist, accountant, and counselor default roles receive read access. Database RLS and RPC checks enforce institute and branch scope.

## Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/academic-exams` | Paginated exam list; filters: `status`, `exam_type`, `batch_id`, `course_id`, `start_from`, `start_through`, `search`, `limit`, `offset` |
| POST | `/academic-exams` | Create a draft (`name`, optional `description`, `exam_type`, `start_date`, `end_date`) |
| GET | `/academic-exams/:examId` | Exam details, derived course summaries, participating batches and papers |
| PATCH | `/academic-exams/:examId` | Update draft metadata |
| PUT | `/academic-exams/:examId/batches` | Replace draft participating batches: `{ "batches": ["<uuid>"] }` |
| PUT | `/academic-exams/:examId/papers` | Replace draft papers and schedules |
| POST | `/academic-exams/:examId/schedule` | Validate and atomically snapshot paper eligibility, then transition to `scheduled` |
| POST | `/academic-exams/:examId/start` | Transition `scheduled` to `in_progress` |
| POST | `/academic-exams/:examId/complete` | Transition `in_progress` to `completed` |
| POST | `/academic-exams/:examId/cancel` | Cancel draft, scheduled, or in-progress exam; optional `{ "reason": "..." }` |
| GET | `/academic-exams/:examId/eligibility` | Paginated roster preview for drafts or persisted roster for scheduled exams |

Papers accept `subject_id`, `title`, `max_marks`, nullable `passing_marks`, nullable `starts_at`/`ends_at`, nullable `instructions`, and `sort_order`. Timestamps require an explicit UTC offset. Their institute-local dates must lie within the exam period. Every paper must have times before scheduling. A selected subject must be active and associated with every participating batch's course.

## Lifecycle and data rules

- Types: `unit_test`, `monthly_test`, `mock_test`, `midterm`, `final`, `other`.
- Statuses/transitions follow `DEC-2026-041`; scheduled, in-progress, completed, and cancelled exams cannot be edited. No archive or delete endpoint exists.
- Schedule atomically inserts one pending eligibility row per active/on-hold enrollment and paper, tied to the effective batch assignment on the paper's institute-local date. Current batch membership does not rewrite the snapshot.
- No result marks entry, grading, publication, overlap/conflict rules, or invigilator assignment is exposed by BE-11.

## Error codes

Common errors include `EXAM_NOT_FOUND`, `EXAM_IMMUTABLE`, `EXAM_TRANSITION_INVALID`, `EXAM_BATCH_INVALID`, `DUPLICATE_EXAM_BATCH`, `EXAM_SUBJECT_COURSE_MISMATCH`, `EXAM_PAPER_OUTSIDE_PERIOD`, `EXAM_BATCHES_REQUIRED`, and `EXAM_PAPERS_REQUIRED`.
