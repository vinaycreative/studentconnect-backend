# Feature: institute-rbac-branch-authorization

- **Status:** Complete
- **Branch:** feat/institute-rbac-branch-auth
- **Owner/session:** Task 08 — Institute RBAC and Branch Authorization

## Goal & scope
- Outcome: Implement Institute RBAC management APIs, reusable branch access resolution and authorization, reusable permission & branch authorization middleware, anti-escalation safeguards, and consistent Supabase RLS & PostgreSQL RPC enforcement.
- In scope:
  - Migration `supabase/migrations/20261203180000_institute_rbac_and_branch_auth.sql`:
    - Add `private.has_branch_access`, `private.authorized_branch_ids`, `private.actor_has_all_role_permissions`, `private.actor_has_all_branch_access`, and `private.can_manage_member_branches` RLS/RPC helper functions.
    - Add system-role protection & role/branch integrity triggers (`protect_institute_system_role`, `validate_institute_member_role_assignment`, `validate_institute_member_branch_assignment`, `protect_owner_branch_access`).
    - Tighten RLS policies on `institute_roles`, `institute_role_permissions`, `institute_member_roles`, `institute_member_branches`, and `institute_members` to prevent privilege escalation and unauthorized branch delegation directly at the DB layer.
    - Add `authenticated`-only `SECURITY DEFINER` RPCs for atomic role creation, update, archival, role permission assignment, member role assignment/revocation, and member branch access updates.
  - Reusable authorization middleware (`src/middleware/`):
    - `institute-rbac.middleware.ts`: `loadInstituteAuthorization`, `requireInstitutePermission`, `requireAnyInstitutePermission`.
    - `branch-access.middleware.ts`: `resolveBranchAccess`, `requireBranchAccess`.
    - `institute-authorization.middleware.ts`: `requireInstituteAuthorization` composing authentication, active institute context, subscription eligibility, feature entitlement, required permissions, and branch access.
  - Institute RBAC & Branch Access endpoints (`src/modules/institutes/rbac/`, mounted under `/v1/institutes/:instituteId`):
    - `GET /permissions` (grouped by module + flat list)
    - `GET /roles`, `GET /roles/:roleId`, `POST /roles`, `PATCH /roles/:roleId`, `PUT /roles/:roleId/permissions`, `POST /roles/:roleId/archive`
    - `GET /me/authorization`
    - `GET /members/:memberId/roles`, `PUT /members/:memberId/roles`, `POST /members/:memberId/roles`, `DELETE /members/:memberId/roles/:roleId`
    - `GET /members/:memberId/permissions`
    - `GET /members/:memberId/branches`, `PUT /members/:memberId/branches`
- Out of scope:
  - Full branch CRUD (`POST/PATCH/DELETE /branches`), employee management, professor management, and academic/student/finance modules.
  - Inventing unapproved predefined role permission mappings beyond the 6 Foundation permissions + `administrator` initialization.

## Contracts (only applicable entries)
- API:
  - Read endpoints (`GET /permissions`, `GET /roles`, `GET /roles/:roleId`, `GET /me/authorization`, `GET /members/:memberId/roles`, `GET /members/:memberId/permissions`, `GET /members/:memberId/branches`): require `requireInstituteAuth` + `requireInstituteContext` + appropriate self/permission checks.
  - Mutation endpoints (`POST /roles`, `PATCH /roles/:roleId`, `PUT /roles/:roleId/permissions`, `POST /roles/:roleId/archive`, `PUT/POST/DELETE /members/:memberId/roles*`, `PUT /members/:memberId/branches`): enforce `requireInstituteAuth`, `requireInstituteContext`, `requireActiveSubscription`, and `roles.manage` (or `members.manage`/`branches.manage` for branch access).
- Auth/authorization:
  - Ownership derives exclusively from `institutes.owner_member_id`, independent of role assignments.
  - Owners have access to all permissions and all branches, subject to subscription eligibility and entitlements.
  - Multiple roles are additive (union of permissions across active roles).
  - Administrators (`system_key = 'administrator'`) receive `branch_access_type = 'all'` by default when assigned to a member without explicit branch restrictions.
  - Non-owner actors cannot create, edit, archive, assign, or revoke roles/permissions beyond their own effective permissions, cannot assign/revoke roles on the owner, and cannot grant `all` or unauthorized branch access.
- Data:
  - Reuses existing Foundation tables (`institute_permissions`, `institute_roles`, `institute_role_permissions`, `institute_member_roles`, `institute_members`, `institute_member_branches`, `institute_branches`).

## Acceptance criteria & verification
| ID | Observable result | Test / evidence | Status |
| --- | --- | --- | --- |
| AC-01 | Migration applies cleanly with system-role protection, anti-escalation RLS, branch access predicates, and atomic RPCs | Rolled-back `psql` verification + applied `20261203180000` to `ghgspbdhbwkqrkcagtvo` | Verified |
| AC-02 | Owner access works independently of role assignments while still subject to subscription/entitlement gates | `tests/institute-rbac.unit.test.ts`, `tests/institute-rbac.integration.test.ts` | Verified |
| AC-03 | Multiple-role additive permissions, custom role CRUD, role archival eligibility, and effective permission resolution work end-to-end | `tests/institute-rbac.unit.test.ts`, `tests/institute-rbac.integration.test.ts` | Verified |
| AC-04 | Branch access (`all` vs `selected`), Administrator default `all`, branch middleware, and cross-institute branch rejection work | `tests/institute-rbac.unit.test.ts`, `tests/institute-rbac.integration.test.ts` | Verified |
| AC-05 | Privilege escalation, unauthorized role/branch delegation, and cross-tenant isolation are blocked in both API and Supabase RLS | `tests/institute-rbac.unit.test.ts`, `tests/institute-rbac.integration.test.ts` | Verified |
| AC-06 | `typecheck`, `lint`, `build`, and full `vitest` suite pass | `npm run typecheck && npm run lint && npm run build && npm test` | Verified |

## Plan / checkpoints
- [x] Author feature specification
- [x] Create and verify migration `20261203180000_institute_rbac_and_branch_auth.sql` and update `src/types/supabase.ts`
- [x] Implement reusable RBAC, branch access, and composed authorization middleware
- [x] Implement `src/modules/institutes/rbac/` and mount in `src/modules/institutes/institutes.routes.ts`
- [x] Write unit and live Supabase integration tests and verify all checks
- [x] Update `docs/DECISIONS.md`, `docs/STATE.md`, `docs/CHANGELOG.md`, `docs/database/01-foundation.md`, and mark feature complete
