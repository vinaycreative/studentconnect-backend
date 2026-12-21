# Feature: SP-BE-12 Student Assignments & Submissions

- **Status:** Implemented locally; one unrelated full-suite failure remains
- **Branch:** `feat/sp-be-12-student-assignments`

## Goal & scope
- Add student-only assignment discovery/details and own submission/evaluation reads.
- Add online text/file submission and resubmission only when the existing lifecycle permits it.
- Reuse SP-BE-05 context, assignment audience rules and SP-BE-10 private storage. No new tables.

## Existing lifecycle decisions
- Draft saving does not exist in the schema and will not be added.
- Late work is accepted while an assignment is published; responses report `is_late`. Staff closing the assignment ends submission access.
- One submission exists per assignment/enrollment. New submissions are atomic; only `returned` work can be resubmitted in place. Evaluated/submitted work is locked.
- Students can submit online for `online` or `either` assignments. Offline records remain a CRM staff workflow.
- Evaluation marks and feedback are returned using existing `submitted`, `returned`, and `evaluated` statuses; there is no separate publication flag.

## Contracts
- `GET /v1/student/institutes/:instituteId/academic-assignments`: published/closed eligible assignments; optional course, subject, batch, submission status and due date filters with limit/offset.
- `GET /v1/student/institutes/:instituteId/academic-assignments/:assignmentId`: one eligible assignment with the student's submission and evaluation fields.
- `GET /v1/student/institutes/:instituteId/academic-assignments/:assignmentId/submissions`: own submissions for the eligible enrollments.
- `GET /v1/student/institutes/:instituteId/academic-assignments/:assignmentId/submissions/:submissionId`: one own submission only.
- `POST /v1/student/institutes/:instituteId/academic-assignments/:assignmentId/submissions`: online submission or returned-work resubmission; `enrollment_id` must resolve to the authenticated student's institute enrollment.
- `PUT /v1/student/institutes/:instituteId/academic-assignments/:assignmentId/submission-files`: upload one validated private file for an eligible assignment. `file_id` can only be attached to an owned submission and cannot be reused in another submission.
- All endpoints require student auth, institute context, subscription, `student_portal.enabled`, and `academic.enabled`. Direct submission table writes remain revoked; the existing transaction RPC verifies student identity and eligible target on student calls.

## Acceptance criteria & verification
| ID | Observable result | Test / evidence | Status |
| --- | --- | --- | --- |
| AC-01 | Student sees only eligible published/closed assignments and safe details | `tests/academic-assignments.integration.test.ts` | Passed |
| AC-02 | Own text/file submissions obey deadlines, mode, and returned-only resubmission | Student integration suite and transactional RPC | Passed |
| AC-03 | Concurrent submit and cross-institute writes are rejected | Integration suite and RPC locking | Passed |
| AC-04 | Private upload/download ownership and evaluation feedback are enforced | Student integration suite | Passed |
| AC-05 | CRM assignment/evaluation behavior and direct student database restrictions remain intact | Existing BE-10 integration plus student token checks | Passed |
| AC-06 | Full suite, typecheck, lint and build complete | Full suite: 68 files / 225 tests passed, one unrelated platform plans assertion failed; typecheck, lint and build passed | Partial |

## Plan / checkpoints
- [x] Inspect current lifecycle, schema, RLS, student auth and private storage contracts.
- [x] Add the student RPC branch and student-facing routes.
- [x] Add integration coverage for positive/negative access, concurrency and CRM regressions.
- [x] Apply forward migration locally without reset; run tests and static checks.
