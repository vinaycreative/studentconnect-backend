# Institute Attendance Domain

**Status:** Approved business requirements
**Database:** [Institute Attendance](../database/08-institute-attendance.md)

## Purpose

Record a student's physical arrival and departure at an institute reception. These visits are independent of academic batch and lecture attendance.

## Requirements

- Reuse BE-03 card resolution for card-based check-in and check-out.
- Require an active student profile and active institute enrollment.
- Record the branch where the visit occurs. Active institute enrollment is not restricted to that same branch.
- Require an active branch to start a visit; an authorized checkout may close an existing visit after its branch becomes inactive.
- Allow multiple visits per institute-local day while preventing concurrent duplicate open visits for a student.
- Support explicit check-in and check-out, manual historical entry, and authorized timestamp corrections.
- Preserve correction and void history with actor, reason and before/after state.
- Use the institute IANA timezone to store the local attendance date alongside absolute timestamps.
- Academic holidays do not suppress physical arrival records.
- A missing reception visit is not an absence and must not enter academic attendance calculations.
- Keep visit history valid after card replacement or revocation; store student identity rather than depending on an active card.
- Require institute attendance permissions, branch authorization, an active subscription and the existing `academic.enabled` entitlement.

Reception visits do not use `academic_attendance_sessions` or `academic_student_attendance` and do not create lecture attendance.
