# SUB-BE-13 — Student Portal Subscription Access Control

- **Status:** Implemented; typecheck, build, lint, and unit tests passed (no DB migration required)
- **Branch:** `feat/sub-be-13-student-portal-subscription-access`
- **Policy authority:** [Approved subscription specification](sub-be-01-approved-subscription-specification.md)

## Overview

Extends the existing owner-level subscription `access_mode` (`full` | `read_only` | `denied`) established in [SUB-BE-12](sub-be-12-subscription-expiration-readonly.md) to the Student Portal without introducing student subscriptions, new DB statuses, or grace periods.

## Effective access modes

Resolved from the **institute owner's** effective subscription (`subscriptionsService.resolveEffectiveForInstitute(instituteId)`), never from the student's personal account:

| Condition | `access_mode` | `restriction_reason` | Student Portal reads | Student Portal mutations |
|---|---|---|---|---|
| Active trial / paid / cancelled with remaining paid period, `student_portal.enabled = true` | `full` | `null` | Allowed (within student auth/entitlements) | Allowed (within student auth/entitlements) |
| Active subscription with `student_portal.enabled = false` | `denied` | — | Rejected (`403 STUDENT_PORTAL_DISABLED`) | Rejected |
| Expired trial / expired paid / ended cancelled (institute active, student active) | `read_only` | `INSTITUTE_SUBSCRIPTION_EXPIRED` | Allowed (within student auth) | Rejected (`403 SUBSCRIPTION_READ_ONLY`) |
| Unsubscribed / deactivated institute | `denied` | — | Rejected (`403 SUBSCRIPTION_REQUIRED` / `INSTITUTE_UNAVAILABLE`) | Rejected |
| Suspended student membership | — | — | Rejected (`403 STUDENT_MEMBERSHIP_RESTRICTED`) | Rejected |

## Safe student-facing contract

- `GET /v1/student/institutes` exposes `access_mode`, `restriction_reason`, and `portal_access_eligible: true` for both `full` and `read_only` eligible institutes.
- `GET /v1/student/institutes/:instituteId/context` exposes only `access_mode` and `restriction_reason` (`'INSTITUTE_SUBSCRIPTION_EXPIRED' | null`). No owner pricing, billing history, payment refs, subscription IDs, resource limits, overrides, credit balances, or provider credentials are exposed.
- Rejected mutations return `403 SUBSCRIPTION_READ_ONLY` with the student-safe message: `"Your institute's subscription has expired. You currently have read-only access."`

## Route coverage matrix

| Group | Routes | Behavior when `read_only` |
|---|---|---|
| Membership & context | `GET /institutes`, `GET /institutes/:instituteId/context`, `profile`, `id-card`, `dashboard` | Allowed (read-only) |
| Academic reads | `courses`, `batches`, `timetables`, `lectures`, `holidays`, `attendance-*`, `academic-materials`, `academic-assignments` (GET), `exams` (GET), `attempts/:id` (GET), `review` (GET), `exam-results`, `academic-performance`, `rankings`, `rewards`, `practice-tests` (GET), `academic-files/:fileId/download` | Allowed (read-only) |
| Fees & communication reads | `fee-summary`, `fee-agreements`, `installments`, `payments`, `receipts`, `adjustments`, `refunds`, `announcements`, `communication-consent`, `communication-preferences` (GET) | Allowed (read-only) |
| Notification preferences | `PATCH /institutes/:instituteId/communication-preferences` | Preserved (self-service opt-out/preference safety exception, matching member preferences `requireSubscription: false`) |
| Assignment mutations | `POST .../academic-assignments/:assignmentId/submissions`, `PUT .../academic-assignments/:assignmentId/submission-files` | Rejected (`403 SUBSCRIPTION_READ_ONLY`) |
| Competitive exam mutations | `POST .../exams/:examId/attempts`, `PUT .../exams/:examId/attempts/:attemptId/answers/:questionId`, `POST .../exams/:examId/attempts/:attemptId/submit` | Rejected (`403 SUBSCRIPTION_READ_ONLY`) |
| Practice test mutations | `POST .../practice-tests/:examId/attempts`, `PUT .../practice-tests/:examId/attempts/:attemptId/answers/:questionId`, `POST .../practice-tests/:examId/attempts/:attemptId/submit` | Rejected (`403 SUBSCRIPTION_READ_ONLY`) |

## Limitations & unresolved product decisions

1. **Historical entitlement snapshot limitation:** `private.build_institute_entitlement_snapshot` sets `is_enabled: false` (`default_disabled`) for all features once a subscription expires. In `read_only` mode, `resolveStudentInstituteContext` preserves authorized reads without strictly re-checking live `student_portal.enabled` / `requiredFeature` (which would otherwise fail closed on every expired read). A future DB enhancement can resolve historical plan-version entitlements for expired institutes if differentiated historical gating is required.
2. **In-progress examination attempts during expiration:** Currently blocked from saving answers/submitting once `access_mode === 'read_only'`. Existing saved answers are preserved and never deleted or force-submitted. Product approval is required to decide whether legitimately started attempts may finish within their original server deadline.
3. **In-progress assignment file uploads during expiration:** Currently blocked once `read_only`. Product confirmation needed if partial uploads need special grace handling.
4. **In-flight student payments:** No student payment initiation route currently exists in the Student Portal backend.
5. **Notification preference exception:** Self-service `PATCH /communication-preferences` remains permitted so students can manage/opt out of communications during read-only mode. Confirm with product if this should be restricted instead.
