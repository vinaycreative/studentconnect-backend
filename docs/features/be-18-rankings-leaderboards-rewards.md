# BE-18 — Rankings, Leaderboards & Rewards

- **Status:** In progress on the existing examination feature branch, per user direction.
- **Implementation basis:** Existing official `academic_student_exam_results`; practice purpose is rejected for rankings. Online rankings require published official results and examination availability closure.

## Implemented

- Optional exam fields: rankings enabled, selected batch/branch/institute scopes, and student visibility (`private`, `own_rank`, `full_leaderboard`). Ranking configuration is draft-only; practice ranking is rejected.
- Forward migration `20261217200006_be18_exam_rankings_rewards.sql`: finalized ranking run snapshots and rank entries; institute-defined reward configuration and award lifecycle tables; tenant FKs, indexes, RLS, read grants, and configure/finalize RPCs.
- Migration `20261217200007_be18_reward_lifecycle.sql`: draft reward create/update/delete; announced reward cancellation with required reason; award confirm/distribute/cancel RPCs; rewards publish transactionally when exam is scheduled.
- Migration `20261217200008_be18_cancel_exam_rewards.sql`: exam cancellation cancels published, undistributed rewards and pending/confirmed awards; distributed awards remain historical.
- Migration `20261217200009_be18_ranking_refinalization.sql`: preserves superseded ranking snapshots, requires a reason after any prior finalization, records the new snapshot version, and leaves prior award allocations unchanged for explicit staff review.
- CRM endpoints: configure ranking scopes, finalize, scoped leaderboard with filters/pagination, manage draft rewards, cancel announced rewards, confirm/distribute/cancel awards.
- Student endpoint: own finalized ranks and applicable awards; full top-100 leaderboard is returned only when exam visibility is `full_leaderboard`. No student identifiers/contact details are exposed in the public student leaderboard.

## Ranking and reward rules implemented

- Finalization requires a non-practice exam, `completed` status, official results publication, closed online availability, and no pending/ungraded result rows.
- A rankable participation must have a complete result row for every exam paper and be present on every paper. Absent, excused, incomplete, and cancelled results do not rank. A present score of zero or below zero remains a valid score.
- Aggregate score is the sum of authoritative obtained marks; maximum is the sum of paper maximum marks; percentage is rounded to two decimals for display. Rank order uses unrounded aggregate marks. PostgreSQL `rank()` gives shared positions (1, 1, 3); there is no speed or identity tiebreaker.
- Ranking runs and entries are immutable snapshots with scope, participant count, enrollment, historical batch assignment, batch/branch, score, percentage, rank and version. Leaderboard filters page the snapshot without recalculating positions.
- Authorized post-finalization result corrections require CRM staff to refinalize with a reason. The prior snapshot is retained as superseded, the new version becomes current, and historical awards are not silently revoked or reassigned.
- A published reward matching an entry's scope and rank range produces one award per eligible entry. Tied students at a rewarded shared rank each receive an award record; institutes must account for that when setting physical/monetary rewards.
- Reward distribution remains an institute operation. Fee changes are not automated; staff must use the existing authorized fee-adjustment flow.

## Remaining work and limits

- Competitive online automatic evaluation is not connected to the official result rows in this checkout, so online ranking requires that integration before it can produce valid results. Offline ranking uses the current published result system.
- Online competitive attempt results are not yet integrated into official `academic_student_exam_results`, so online ranking calculation remains unavailable until BE-16 integration supplies these official rows. Active-attempt and reattempt resolution gates are therefore also not verifiable through rankings yet.
- Subject-wise score breakdown is not stored in ranking entries yet; leaderboard currently returns aggregate result snapshots.
- Student login issuance, practice/attempt APIs and student leaderboard live flow depend on unfinished BE-16 runtime.
- The pasted BE-18 request ended mid-sentence during the tied-winner recommendation; shared-rank awards are used, so each tied winner receives the configured award. This behavior is documented for institute staff.

## Verification

Migrations `20261217200006`–`20261217200009` applied to local Supabase without reset or remote access. Generated types synchronized. Typecheck, lint, build, and focused `academic-exam-results.integration.test.ts` (3/3) pass, including correction, reason-required refinalization, superseded history, rank change, reward retention, and cross-tenant checks. No remote database operation was performed.
