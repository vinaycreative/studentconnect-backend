# Feature: institute-branch-management

- **Status:** Complete
- **Branch:** feat/institute-branch-management
- **Owner/session:** Task 09 — Institute and Branch Management

## Goal & scope
- Outcome: Implement Institute profile/branding/settings retrieval & update APIs and complete Branch Management APIs (create, list, retrieve, update, deactivate, activate, archive, set default) backed by atomic PostgreSQL RPCs, branch-scoped RLS, per-institute quota concurrency enforcement, and updated permission catalog & predefined role mappings.
- In scope:
  - Migration `supabase/migrations/20261203193000_institute_and_branch_management.sql`:
    - Register `institute.read` and `branches.read` in `institute_permissions`.
    - Update `private.initialize_institute_roles` and backfill existing predefined roles (`administrator` receives all permissions; `receptionist`, `accountant`, `counselor`, `professor` receive `institute.read` and `branches.read` only).
    - Tighten `institute_branches` RLS policies for branch-scoped read/write isolation.
    - Add `private.allocate_branch_code` and `authenticated`-only `SECURITY DEFINER` RPCs for atomic branch creation, update, activation/deactivation, archival, and default branch transition.
  - Institute management (`src/modules/institutes/`):
    - Reuse `GET /v1/institutes/:instituteId` (adding `institute.read` / `institute.update` permission check for non-owners while preserving unsubscribed dashboard/setup access and cross-tenant `404` behavior).
    - Add `PATCH /v1/institutes/:instituteId` with strict validation for `branding` and `settings` (preserving `settings.onboarding`), protection for system-managed fields (`id`, `code`, `slug`, `owner_member_id`, `status`, timestamps), `requireActiveSubscription`, and `institute.update`.
  - Branch management (`src/modules/institutes/branches/`, mounted at `/v1/institutes/:instituteId/branches`):
    - `GET /` (`branches.read` | `branches.manage`, scoped by caller branch access).
    - `GET /:branchId` (`branches.read` | `branches.manage`, scoped by caller branch access, including historical archived branches).
    - `POST /` (`requireActiveSubscription` + `branches.manage` + all-branch scope, unique `BR-XXXXXXXX` code, per-institute `FOR UPDATE` `branches.limit` enforcement).
    - `PATCH /:branchId` (`requireActiveSubscription` + `branches.manage` + branch access, rejects archived branches and system-managed fields).
    - `POST /:branchId/deactivate`, `POST /:branchId/activate`, `POST /:branchId/archive` (atomic default-branch replacement validation, historical relationship preservation, reactivation quota enforcement).
    - `POST /:branchId/set-default` (atomic default branch switch requiring active target branch).
- Out of scope:
  - Employee, professor, academic, or student management APIs.
  - Ownership transfer and new business tables.

## Contracts (only applicable entries)
- Branch mutations use RPCs exclusively; authenticated direct column writes are revoked. Institute profile updates retain their RLS client path with a database trigger enforcing active status and subscription eligibility. `include_archived=false` excludes archived branches.
- API:
  - `GET /v1/institutes/:instituteId` -> `200 { data: { institute } }`
  - `PATCH /v1/institutes/:instituteId` -> `200 { data: { institute } }`
  - `GET /v1/institutes/:instituteId/branches` -> `200 { data: { branches }, pagination }`
  - `GET /v1/institutes/:instituteId/branches/:branchId` -> `200 { data: { branch } }`
  - `POST /v1/institutes/:instituteId/branches` -> `201 { data: { branch } }`
  - `PATCH /v1/institutes/:instituteId/branches/:branchId` -> `200 { data: { branch } }`
  - `POST /v1/institutes/:instituteId/branches/:branchId/deactivate` -> `200 { data: { branch } }`
  - `POST /v1/institutes/:instituteId/branches/:branchId/activate` -> `200 { data: { branch } }`
  - `POST /v1/institutes/:instituteId/branches/:branchId/archive` -> `200 { data: { branch } }`
  - `POST /v1/institutes/:instituteId/branches/:branchId/set-default` -> `200 { data: { branch } }`
- Auth/authorization:
  - Owners access all permissions and all branches (subject to subscription/entitlements).
  - Non-owners require `institute.read`/`institute.update` for profile reads, `institute.update` for profile updates, `branches.read`/`branches.manage` for branch reads, and `branches.manage` + appropriate branch scope for branch mutations.
  - Unsubscribed institutes retain `POST /:instituteId/setup` and profile/branch read access while paid mutations require an active subscription.
- Data:
  - Reuses `institutes`, `institute_branches`, `institute_permissions`, `institute_roles`, `institute_role_permissions`, and `institute_member_branches`.
  - Concurrency serialized via `FOR UPDATE` row locks on `institutes` and `institute_branches`.

## Acceptance criteria & verification
| ID | Observable result | Test / evidence | Status |
| --- | --- | --- | --- |
| AC-01 | Migration registers `institute.read` / `branches.read`, updates predefined role mappings safely, tightens `institute_branches` RLS, and adds atomic branch RPCs | Rolled-back `psql` dry-run + applied `20261203193000` to `ghgspbdhbwkqrkcagtvo` | Verified |
| AC-02 | `GET`/`PATCH /v1/institutes/:instituteId` validate branding/settings, protect system fields, preserve setup/unsubscribed profile read restrictions, and enforce `institute.update` | `tests/institutes.unit.test.ts`, `tests/institute-branches.integration.test.ts` | Verified |
| AC-03 | Branch CRUD, unique codes, atomic default switching, default-branch protection on archive/deactivate, and historical preservation work end-to-end | `tests/institute-branches.unit.test.ts`, `tests/institute-branches.integration.test.ts` | Verified |
| AC-04 | Per-institute `branches.limit` quota and concurrent branch creation serialization prevent exceeding limits across single and multi-institute owners | `tests/institute-branches.integration.test.ts` | Verified |
| AC-05 | Owner vs `all` vs `selected` branch access, predefined role permissions, and cross-tenant isolation hold across API and direct Supabase RLS | `tests/institute-branches.integration.test.ts` | Verified |
| AC-06 | `typecheck`, `lint`, `build`, and full sequential `vitest` suite pass | `npm run typecheck && npm run lint && npm run build && npx vitest run --fileParallelism=false` (`15/15` files, `59/59` tests pass) | Verified |

## Plan / checkpoints
- [x] Author feature spec and SQL migration `20261203193000_institute_and_branch_management.sql`
- [x] Verify migration in rolled-back transaction, apply to dev DB, and regenerate `src/types/supabase.ts`
- [x] Implement Institute retrieval permission check and `PATCH /v1/institutes/:instituteId` with branding/settings validation
- [x] Implement `src/modules/institutes/branches/` and mount in `src/modules/institutes/institutes.routes.ts`
- [x] Write unit and live Supabase integration tests (including concurrency, quota, default-branch integrity, and RLS)
- [x] Run `typecheck`, `lint`, `build`, and `npm test`, and update documentation & `STATE.md`
