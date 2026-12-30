# SUB-BE-05 — Institute, Branch & Student Quota Enforcement

- **Status:** Implemented; focused local verification passed
- **Branch:** `feat/sub-be-05-institute-branch-student-quota-enforcement`
- **Policy authority:** [Approved subscription specification](sub-be-01-approved-subscription-specification.md)

## Enforcement contract

| Resource | Key | Scope and count | Protected increases | Atomic protection |
|---|---|---|---|---|
| Institutes | `institutes.limit` | Owner; owned institutes whose status is not `deactivated` | Additional institute creation | Existing owner account row lock in `create_additional_institute` |
| Branches | `branches.limit` | Institute; `institute_branches.status = 'active'` | Creation, activation/reactivation | Existing institute row lock in branch entitlement trigger/RPC |
| Students | `students.limit` | Institute; distinct `students` rows with `status = 'active'` | Profile creation, admission-created student, activation/reactivation | `trg_students_enforce_entitlement_limit` calls the existing institute lock and effective entitlement resolver |

Entitlements resolve from the current effective owner subscription, its published plan version, and the existing subscription override precedence. Missing/disabled entitlement and absent active subscription retain their existing denial semantics. Null numeric limits remain unlimited. Zero denies the first active resource. Scheduled subscriptions do not become effective before activation. Existing resource records are never changed automatically.

Student quota is per student profile row, independent of enrollment count. Additional enrollments and batch transfers do not insert or reactivate a student and consume no extra capacity. Inactive and archived students do not count; their historical records remain. Deactivation releases capacity. A status-neutral edit skips the quota check. A reactivation takes the institute lock and checks the current usage.

## Admission safety

`create_student_admission` creates the student profile, enrollment, fee agreement, installments, optional batch assignment, and enquiry conversion in one database function transaction. The student trigger runs on the new active student insert before later writes. A quota error aborts the RPC transaction, so none of those records commit and no successful HTTP response/notification is returned.

## Existing operations reviewed

- Institute registration retains its initial pre-trial onboarding path. Additional institute creation already calls the owner-level quota lock. Initial setup activates the existing institute and does not add an institute usage unit.
- No institute reactivation/restoration endpoint or ownership-transfer workflow is registered. Existing institute usage excludes `deactivated`; this task does not add lifecycle operations or change that definition.
- Branch creation and activation/reactivation already use the branch entitlement lock. Active edits do not increase usage; deactivation releases capacity. Archived branches cannot be reactivated under the current lifecycle contract.
- Student profile creation and admission creation now share database enforcement through the student table trigger, covering direct calls to their RPCs as well as API routes. Status changes are covered by the same trigger.
- Bulk import calls the existing profile creation RPC for each row. Each row is protected atomically; the import is not a batch transaction and can preserve earlier successful rows if a later row exceeds quota.
- Enquiry-to-admission conversion uses the admission RPC, so its enquiry update rolls back with a rejected student insert.

## Usage and errors

`GET /v1/institutes/:instituteId/usage` resolves usage from the database snapshot counter, which counts active student rows. `GET /v1/subscriptions/usage` now counts active student rows per owned institute instead of reporting zero. Both compute remaining capacity and over-limit status from the effective entitlement, including overrides; counts remain visible when they exceed the limit.

Student profile and admission APIs map `ENTITLEMENT_LIMIT_EXCEEDED` to HTTP 409 with a stable machine-readable code. Subscription-required and disabled-entitlement failures remain distinct 403 responses. The existing centralized error response shape is unchanged.

## Approved plan values

| Plan | Institutes / owner | Active branches / institute | Active students / institute |
|---|---:|---:|---:|
| Trial | 1 | 1 | 100 |
| Starter | 1 | 1 | 200 |
| Growth | 1 | 2 | 400 |
| Professional | 1 | 3 | 500 |

These values are database-configured in published plan entitlements; application code does not branch by plan name or embed quota constants.

## Verification record

The task-specific integration test applies a subscription-level student limit override to an isolated owner, then races two active profile creates with one unit remaining. One request returned 201 and one returned 409; final active usage was exactly 2/2. The test also checks accurate owner/institute usage, a quota-neutral edit, released capacity after deactivation, rejected reactivation at capacity, and admission rollback with no student or enrollment row. Existing branch integration verified branch quota concurrency and lifecycle behavior. Student profile/admission/branch suites passed (4 files / 5 tests), COM-BE-45A admission/email regression passed (1 file / 1 test), and focused unit suites passed (3 files / 15 tests). Typecheck, lint and build passed. Full `npm test` ran 136 files: 98 passed and 38 failed (431 tests passed, 50 failed, 1 skipped), chiefly existing integration fixtures calling the now-obsolete `/setup` after activation; a platform-auth test also collides with the existing local super administrator. Relevant fixtures touched for this task were updated and rerun successfully.

## Remaining lifecycle decision

The existing owner count includes institutes in every state except `deactivated`, while institute activation is part of initial onboarding and no reactivation/restoration API exists. No additional lifecycle semantics were introduced. Product clarification is needed before a future institute restoration or ownership-transfer workflow is added.
