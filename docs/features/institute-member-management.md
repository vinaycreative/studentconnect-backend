# Feature: institute-member-management

- **Status:** Complete
- **Branch:** feat/institute-branch-management
- **Owner/session:** Task 10 — Institute Member Management and Invitations

## Goal & scope
- Outcome: Implement Institute Member Management (create, list with pagination/search/filters, retrieve, update, deactivate, reactivate, archive) and Member CRM Access Invitations (invite new or existing authentication accounts, inspect, resend with cooldown & token rotation, revoke, accept/link with verified authorization, expiry, and duplicate prevention) backed by `institute_member_invitations`, atomic PostgreSQL RPCs, tightened `institute_members` RLS, and `members.read` / `members.manage` / `members.invite` permissions (`DEC-2026-014`).
- In scope:
  - Migration `supabase/migrations/20261203230000_institute_member_management_and_invitations.sql`:
    - Register `members.read` and `members.invite` in `institute_permissions` and grant them to `administrator` (leaving other predefined role mappings unchanged).
    - Create `public.institute_member_invitations` with SHA-256 `token_hash`, lifecycle statuses (`pending`, `accepted`, `revoked`, `expired`), composite tenant-aware FKs, duplicate-prevention partial unique indexes, `updated_at` trigger, and RLS.
    - Tighten `institute_members` RLS (`SELECT`, `INSERT`, `UPDATE`) for owner protection, branch-scope isolation, and prevention of direct `auth_id` linking bypasses.
    - Add `authenticated`-only `SECURITY DEFINER` RPCs for atomic member lifecycle and invitation management, plus `service_role`-only RPCs for invitation inspection, new-account activation/linking, and existing-account verified linking.
  - Member & Invitation module (`src/modules/institutes/members/`, mounted under `/v1/institutes/:instituteId/members`, `/v1/institutes/:instituteId/invitations`, and `/v1/institutes/invitations/*`):
    - Member CRUD & lifecycle (`GET /members`, `GET /members/:memberId`, `POST /members`, `PATCH /members/:memberId`, `POST /members/:memberId/deactivate`, `POST /members/:memberId/reactivate`, `POST /members/:memberId/archive`).
    - Invitation management (`GET /invitations`, `POST /members/:memberId/invite`, `POST /invitations/:invitationId/resend`, `POST /invitations/:invitationId/revoke`).
    - Invitation inspection & acceptance (`POST /v1/institutes/invitations/inspect`, `POST /v1/institutes/invitations/accept`, and delegation of `sc_inv_` tokens on `POST /v1/institutes/activate`).
- Out of scope:
  - Employee profile (`institute_employees`) and professor profile (`institute_professors`) management APIs.
  - Ownership transfer and external email/SMS provider integration.

## Contracts (only applicable entries)
- Member pagination totals remain accurate on out-of-range pages. `include_archived=false` excludes archived members; only boolean values or the strings `true`/`false` are accepted.
- API:
  - `GET /v1/institutes/:instituteId/members` -> `200 { data: { members }, pagination }`
  - `GET /v1/institutes/:instituteId/members/:memberId` -> `200 { data: { member } }`
  - `POST /v1/institutes/:instituteId/members` -> `201 { data: { member } }`
  - `PATCH /v1/institutes/:instituteId/members/:memberId` -> `200 { data: { member } }`
  - `POST /v1/institutes/:instituteId/members/:memberId/deactivate` -> `200 { data: { member } }`
  - `POST /v1/institutes/:instituteId/members/:memberId/reactivate` -> `200 { data: { member } }`
  - `POST /v1/institutes/:instituteId/members/:memberId/archive` -> `200 { data: { member } }`
  - `GET /v1/institutes/:instituteId/invitations` -> `200 { data: { invitations }, pagination }`
  - `POST /v1/institutes/:instituteId/members/:memberId/invite` -> `201 { data: { invitation } }`
  - `POST /v1/institutes/:instituteId/invitations/:invitationId/resend` -> `200 { data: { invitation } }`
  - `POST /v1/institutes/:instituteId/invitations/:invitationId/revoke` -> `200 { data: { invitation } }`
  - `POST /v1/institutes/invitations/inspect` -> `200 { data: { invitation, flow, account_exists } }`
  - `POST /v1/institutes/invitations/accept` -> `200 { data: { account, member, institute, invitation, ...tokens? } }`
- Auth/authorization:
  - Enforces `requireInstituteAuth`, `requireInstituteContext`, `requireActiveSubscription` (for mutations), `members.read` / `members.manage` / `members.invite`, `roles.manage` (when assigning/updating roles inline), and branch-scope/anti-escalation boundaries.
  - Primary owner is protected from modification by non-owners and from deactivation/archival.
  - Members do not count against `employees.limit`.
  - Membership deactivation/archival revokes access only to that institute while preserving historical records and unrelated institute sessions/access.
  - Existing-account invitation acceptance requires both a valid invitation token and an authenticated `institute_auth` session matching the invited email, without resetting passwords or creating duplicate accounts.
- Data:
  - Uses `institute_members`, `institute_member_roles`, `institute_member_branches`, `institute_roles`, `institute_auth`, and new `institute_member_invitations`.

## Acceptance criteria & verification
| ID | Observable result | Test / evidence | Status |
| --- | --- | --- | --- |
| AC-01 | Migration registers `members.read` / `members.invite`, creates `institute_member_invitations`, tightens `institute_members` RLS, and adds atomic member & invitation RPCs | Rolled-back `psql` verification + applied `20261203230000` to `ghgspbdhbwkqrkcagtvo` | Verified |
| AC-02 | Member create/list/retrieve/update/deactivate/reactivate/archive, pagination/search/filters, optional role & branch assignment, and `employees.limit` independence work end-to-end | `tests/institute-members.unit.test.ts`, `tests/institute-members.integration.test.ts` | Verified |
| AC-03 | New-account and existing-account invitation flows (hash-only tokens, expiry, resend cooldown/rotation, revocation, duplicate prevention, verified account linking, password preservation) work end-to-end | `tests/institute-members.unit.test.ts`, `tests/institute-members.integration.test.ts` | Verified |
| AC-04 | Primary owner protection, privilege-escalation prevention, branch-scope isolation, membership revocation isolation across institutes, historical preservation, and Supabase RLS hold | `tests/institute-members.integration.test.ts` | Verified |
| AC-05 | `typecheck`, `lint`, `build`, and sequential `vitest` suite pass | `npm run typecheck && npm run lint && npm run build && npx vitest run --fileParallelism=false` | Verified |

## Plan / checkpoints
- [x] Author feature spec, update `docs/database/01-foundation.md` and `docs/DECISIONS.md`
- [x] Author, dry-run, and apply migration `20261203230000_institute_member_management_and_invitations.sql` and regenerate `src/types/supabase.ts`
- [x] Implement `src/modules/institutes/members/`, mount routes, and integrate activation delegation
- [x] Write unit and sequential live Supabase integration tests
- [x] Run `typecheck`, `lint`, `build`, and full sequential `vitest` suite, and update `STATE.md` & `CHANGELOG.md`
