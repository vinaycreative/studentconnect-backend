# SP-BE-17 — Student Rankings, Rewards & Achievements

- **Status:** Implemented; locally verified
- **Branch:** `feat/sp-be-17-student-rankings-rewards`

## Scope and contracts

- `GET /v1/student/institutes/:instituteId/exams/:examId/rankings` returns the authenticated student's current finalized scope rankings and, for `full_leaderboard`, paginated safe entries for each requested scope. Requires completed published non-practice exam results and an own roster record.
- `GET /v1/student/institutes/:instituteId/rewards` returns the authenticated student's own award history, with award state and dates, reward details, exam, rank and scope.
- `GET /v1/student/achievements` returns own achievements across institute memberships that currently pass the SP-BE-05 academic context check. `GET /v1/student/achievements/:achievementId` returns a single owned achievement after checking the record's institute context.
- Existing `POST /v1/student/achievements/:achievementId/consent` remains context and ownership checked. `DELETE` continues to use the ownership-checked database RPC without requiring active institute access, so restricted students can withdraw consent.
- Public showcase route and its database RPC remain unchanged.

## Authorization and data rules

- Student context uses authenticated identity, active institute membership, subscription and `academic.enabled`. Service-side reads explicitly filter institute and resolved student IDs because ranking joins are staff-only under direct RLS.
- Rankings reuse finalized snapshots and existing shared ranks; leaderboard fields omit student IDs, codes, photo URLs and contact data. Practice exams are rejected.
- Reward status, confirmation and distribution dates come from existing award records. Historical awards linked to superseded rankings remain visible as history.
- Student achievement reads map the own achievement row and approved academic/reward relationships to student-facing fields. Student-token direct ranking table access remains denied by RLS; consent grant/withdraw remain existing RPCs.
- No migration, ranking calculation, award lifecycle or public visibility policy changes.

## Acceptance and verification

| ID | Observable result | Evidence | Status |
| --- | --- | --- | --- |
| AC-01 | Published finalized rankings return own rank, count and safe scoped leaderboard | Student examination integration | Passed |
| AC-02 | Own rewards return status and dates; practice is excluded | Student examination integration | Passed |
| AC-03 | Own private achievement list/detail and consent grant work | Student examination integration | Passed |
| AC-04 | Consent withdrawal remains possible during restricted membership | Student examination integration | Passed |
| AC-05 | Public visibility, correction reconciliation and CRM workflows stay intact | Existing exam results integration (3 tests) | Passed |
| AC-06 | Full suite, typecheck, lint and build | Full suite: 69/70 files and 226/227 tests; typecheck/lint/build pass | Passed with existing platform catalog failure |

## Checkpoints

- [x] Review BE-18 rankings/rewards, BE-19 achievement/consent/showcase, SP-BE-05 ownership/RLS and current student routes.
- [x] Add scoped safe student ranking, reward history and achievement detail projections.
- [x] Complete public/CRM regression and full verification; record results.
