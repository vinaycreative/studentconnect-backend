# Academic Rankings & Rewards (BE-18, in progress)

All CRM paths are under `/v1/institutes/:instituteId`; institute authentication, subscription, `academic.enabled`, RBAC, branch, and teacher scope apply.

## CRM APIs

| Method | Path | Purpose |
|---|---|---|
| PUT | `/academic-exams/:examId/rankings` | Draft configuration `{ enabled, scopes: ['batch'|'branch'|'institute'][], visibility: 'private'|'own_rank'|'full_leaderboard' }` |
| POST | `/academic-exams/:examId/rankings/finalize` | Create finalized snapshots after result/closure gates pass; refinalize corrected results with a reason |
| GET | `/academic-exams/:examId/leaderboard` | Finalized scope leaderboard. Query `scope_type`, optional `scope_id`, `search`, `student_id`, `limit`, `offset` |
| GET | `/academic-exams/:examId/rewards` | List configured rewards after exam scope authorization |
| POST | `/academic-exams/:examId/rewards` | Add draft reward with scope, rank range, name, optional description/value/currency |
| PATCH | `/academic-exams/:examId/rewards/:rewardId` | Update draft reward |
| DELETE | `/academic-exams/:examId/rewards/:rewardId` | Remove draft reward |
| POST | `/academic-exams/:examId/rewards/:rewardId/cancel` | Cancel announced reward with reason and cancel pending/confirmed awards |
| POST | `/academic-exams/:examId/reward-awards/:awardId/:action` | `confirm`, `distribute`, or reasoned `cancel` |

The leaderboard is ranked over a persisted scope snapshot. Search/pagination do not recompute rank. Fields include student profile projection, enrollment, historical batch/branch, marks, maximum, percentage, rank, and matching rewards. Staff scope is checked against the exam before service-role hydration.

## Student API

`GET /v1/student/institutes/:instituteId/exams/:examId/rankings` returns the authenticated student's own finalized ranks and awards, plus up to 100 leaderboard entries when the exam allows `full_leaderboard`. `private` rankings are unavailable; `own_rank` returns only the student's ranks. Access also requires a linked active profile and an eligibility roster row for that exam.

## Known limitations

The finalize endpoint accepts `{ "reason": "..." }` when a ranking snapshot already exists. It keeps prior snapshots as superseded and preserves their award allocations for staff review; new awards are attached to the new snapshot. Online ranked results must first be integrated with official `academic_student_exam_results`. Subject-level ranking breakdowns and live student-auth/attempt end-to-end verification remain outstanding. No endpoint exposes preliminary rankings.
