# SUB-BE-06 — Employee, Staff Account, Professor & Custom Role Quotas

- **Status:** Implemented with explicit product decision pending for `staff_accounts.limit` counting policy
- **Policy authority:** [Approved subscription specification](sub-be-01-approved-subscription-specification.md)
- **Migration:** `supabase/migrations/20261230120000_sub_be_06_workforce_role_quotas.sql` (applied locally without reset)

## Approved plan limits

All limits below are institute-scoped numeric entitlements (`feature_type = 'limit'`, `entitlement_scope = 'institute'`) configured via successor published plan versions. Historical published versions, commercial prices, annual billing intervals, 30-day trial duration, Boolean entitlements, and existing subscription references remain immutable.

| Resource | Entitlement key | Trial (30d) | Starter | Growth | Professional | Enforcement status |
|---|---|---:|---:|---:|---:|---|
| Active employees | `employees.limit` (reused) | 3 | 5 | 10 | 20 | Enforced |
| Staff accounts | `staff_accounts.limit` (new) | 3 | 10 | 20 | 20 | Catalog configured; counting/enforcement deferred pending product policy |
| Professors | `professors.limit` (new) | 3 | 10 | 20 | 30 | Enforced |
| Custom roles | `custom_roles.limit` (new) | 3 | 20 | 30 | 40 | Enforced |

## Workforce architecture & relationships

- `public.institute_members` is the central institute-scoped membership record (`auth_id uuid null`). A member may exist without login access (`auth_id IS NULL`).
- `public.institute_employees` is an optional 1:1 profile linked by `(institute_id, member_id)`. Employees do not require CRM login access.
- `public.institute_professors` is an optional 1:1 sibling profile linked by `(institute_id, member_id)`. **Professors do NOT require an employee profile** and external professors do not consume `employees.limit`.
  - A member with both an employee and a professor profile consumes 1 `employees.limit` and 1 `professors.limit`.
  - Because they are independent sibling profiles, Professional's `30` professors vs `20` active employees is representable without schema changes (e.g., up to 20 employee-professors plus 10 external professors).
- `public.institute_member_invitations` tracks invitations per `(institute_id, member_id)` with partial unique indexes guaranteeing at most one pending invitation per member/email. Accepting an invitation links `auth_id` onto the existing active `institute_members` row.
- `public.institute_roles` is strictly institute-wide (no `branch_id`). Predefined system roles have `system_key IS NOT NULL`; custom roles have `system_key IS NULL`.

## Authoritative counting rules

- **`employees.limit`:** `COUNT(*)` of `public.institute_employees` where `institute_id = $1 AND status = 'active'`. Branch assignments, role assignments, and member login status do not multiply usage.
- **`professors.limit`:** `COUNT(*)` of `public.institute_professors` where `institute_id = $1 AND status = 'active'`. Subject, batch, course, and branch assignments do not multiply usage. External professors are counted identically to employee-linked professors.
- **`custom_roles.limit`:** `COUNT(*)` of `public.institute_roles` where `institute_id = $1 AND system_key IS NULL AND status = 'active'`. Predefined system roles (`system_key IS NOT NULL`), inactive/archived custom roles, role assignments (`institute_member_roles`), and permission grants (`institute_role_permissions`) do not consume quota.
- **`staff_accounts.limit`:** Intentionally returns `null` (`tracked: false`) in `private.get_institute_resource_count` and `buildOwnerUsageReport` until the commercial counting rules below are approved.

## Enforcement & concurrency protection

- **Employees (`employees.limit`):** Existing `trg_institute_employees_enforce_limit` and `private.lock_and_assert_institute_limit` in `create_institute_employee` / `reactivate_institute_employee` (unchanged).
- **Professors (`professors.limit`):** New `trg_institute_professors_enforce_limit` (`BEFORE INSERT OR UPDATE OF status, institute_id ON public.institute_professors`). `create_institute_professor` and `reactivate_institute_professor` now acquire `FOR UPDATE` via `private.lock_and_assert_institute_limit(p_institute_id, 'professors.limit', 1)` before any `FOR SHARE` lock on `public.institutes`, preventing lock-upgrade deadlocks and rolling back atomic member inserts on quota failure.
- **Custom roles (`custom_roles.limit`):** New `trg_institute_roles_enforce_limit` (`BEFORE INSERT OR UPDATE OF status, institute_id, system_key ON public.institute_roles`), skipping `system_key IS NOT NULL` and status-neutral active updates. `create_institute_role` and `update_institute_role` (when activating a non-active custom role) acquire `FOR UPDATE` via `private.lock_and_assert_institute_limit` before any `FOR SHARE` lock on `public.institutes`.
- **Error contracts:** Existing HTTP `403` error codes are preserved:
  - `ENTITLEMENT_LIMIT_EXCEEDED` (403) when usage would exceed the effective limit (including zero-valued limits).
  - `ENTITLEMENT_DISABLED` (403) when the entitlement is disabled or missing.
  - `SUBSCRIPTION_REQUIRED` (403) when no active owner subscription exists.

## Usage API integration

- `GET /v1/institutes/:instituteId/usage` reads `private.build_institute_entitlement_snapshot`, now returning `branches.limit`, `employees.limit`, `professors.limit`, `custom_roles.limit`, and `students.limit`.
- `GET /v1/subscriptions/usage` reports those same active counts per owned institute, and surfaces `staff_accounts.limit` with `used: null, remaining: null, tracked: false`.
- Existing over-quota data is never automatically deleted or deactivated; counts remain visible with `exceeded: true` and `remaining: 0`.

## Unresolved product decisions (blockers for `staff_accounts.limit` enforcement)

Existing approved documentation does not specify commercial counting rules for `staff_accounts.limit`. Product approval is required before enabling counting/enforcement on `institute_members` and invitations:

1. Does the institute primary owner consume a staff account slot?
2. Do pending CRM invitations reserve staff account capacity before acceptance?
3. Do inactive/disabled/suspended memberships consume staff account capacity?
4. Do employees and professors who also have CRM login access consume a staff account slot in addition to their `employees.limit` / `professors.limit` profile slot?
5. Confirm whether professor quota is intended to remain independent of `employees.limit` (which allows Professional's 30 professors alongside 20 active employees).
