# Institute Attendance Domain

**Status:** Approved business requirements
**Database:** [Institute Attendance](../database/08-institute-attendance.md)

## Purpose

Record physical arrivals at reception and use receptionist-operated card scanning as the primary mechanism for recording attendance in each lecture attended.

## Requirements

- Reuse BE-03 card resolution for card-based check-in and check-out.
- Require an active student profile and active institute enrollment.
- Record the branch where the visit occurs. Active institute enrollment is not restricted to that same branch.
- Require an active branch to start a visit; an authorized checkout may close an existing visit after its branch becomes inactive.
- Treat check-in as the primary reception action; check-out is optional and students are not required to scan when leaving.
- Allow one open visit per student per institute-local date. A prior-day open visit does not block a new day's check-in. A subsequent lecture scan reuses the open visit; duplicate attendance for the same lecture is idempotent. A student may start another reception visit after explicitly checking out.
- Support explicit check-out, manual historical entry, and authorized timestamp corrections. Do not auto-close visits at lectures' end or at day boundaries, and do not fabricate checkout timestamps.
- Preserve correction and void history with actor, reason and before/after state.
- Use the institute IANA timezone to store the local attendance date alongside absolute timestamps.
- Academic holidays do not suppress physical arrival records.
- A missing reception visit is not an absence and must not enter academic attendance calculations.
- Keep visit history valid after card replacement or revocation; store student identity rather than depending on an active card.
- Require institute attendance permissions, branch authorization, an active subscription and the existing `academic.enabled` entitlement.

Reception visits remain separate records from academic attendance. A successful card scan or manual mark also writes attendance for one explicitly selected lecture and its applicable daily batch record. Every lecture requires its own scan; the scan never marks a subsequent lecture.

Because check-out is optional, an open visit means only that no checkout was recorded for that visit. The on-premises view includes today's unclosed arrivals; it cannot establish actual physical occupancy or distinguish a student who left without scanning.

## Unified lecture and daily attendance integration

- A scanner request identifies the branch and either an explicit `lecture_id` or a unique eligible lecture for the institute-local scan date. If multiple lectures match, return their details for receptionist selection; never guess. An optional `enrollment_id` resolves multiple active enrollments for the course.
- The selected lecture must belong to the requested branch, have status `in_progress` or `completed`, and be scheduled on the scan's institute-local date. The student must have an active enrollment for the lecture's course and branch and an effective batch allocation to that lecture's batch. Academic mismatches are hard errors, including for manual attendance and fee approval.
- Each scan writes only the selected lecture mark. A later lecture requires a separate scan. The same transaction creates/reuses the applicable daily batch session and marks the selected enrollment's effective assignment present when no mark exists.
- An existing daily manual mark or finalized session stays unchanged, but successful lecture attendance and reception recording continue with a clear daily-attendance outcome. Existing lecture marks are idempotent; duplicate scans do not create duplicates.
- There is no extra clock-based scan window. The status and institute-local date rules above govern marking. Session finalization remains explicit. Missing rows are not auto-generated as absences; finalized reports still require an authorized explicit lifecycle action.
- If `fees.enabled` is enabled, check overdue installments only for the selected course enrollment, using the current effective agreement and signed payment-allocation ledger. Due dates use the finance domain's UTC date rule; future installments do not block attendance.
- An overdue balance requires an explicit receptionist approval or denial for the one student, enrollment and lecture. Require an approval reason and record both approvals and denials as immutable academic attendance events with actor, timestamp, reason and fee snapshot. Revalidate the current fee ledger before deciding; all later scans re-evaluate from current financial state.
- Checkout never changes lecture or daily attendance. It remains optional.
