# Feature: institute-employees-professors

- **Status:** Complete
- **Branch:** feat/institute-employees-professors
- **Owner/session:** Task 11 — Employee and Professor Management

## Goal & scope
- Outcome: Implement Institute Employee Management (`institute_employees`) and Professor Management (`institute_professors`) APIs supporting atomic member+profile creation and attaching profiles to existing members, automatic unique `EMP-XXXXXXXX` / `PROF-XXXXXXXX` code generation, employment date and lifecycle transition validation, dual employee/professor profiles per member, external professors without employee profiles or `employees.limit` consumption, concurrency-safe `employees.limit` quota enforcement on employee creation and reactivation, combined member + professional responses, pagination/search/filters, `employees.read` / `professors.read` permissions, and tightened Supabase RLS.
- In scope:
  - Migration `supabase/migrations/20261203235000_institute_employees_and_professors.sql`:
    - Register `employees.read` and `professors.read` in `institute_permissions` and grant them to `administrator` (leaving other predefined role mappings unchanged).
    - Extend `private.can_access_institute_member` for `employees.*` / `professors.*` read access within branch scope, add `private.can_manage_institute_member_profile`, `private.allocate_employee_code`, `private.allocate_professor_code`, and `private.create_institute_member_internal`.
    - Tighten `institute_employees` and `institute_professors` RLS policies (`SELECT`, `INSERT`, `UPDATE`) and column grants (`employee_code`, `professor_code`, `member_id`, `institute_id` immutable on update) plus lifecycle integrity triggers.
    - Add `authenticated`-only `SECURITY DEFINER` RPCs for atomic employee & professor creation (new member or existing member), update, and lifecycle transitions.
  - Employee module (`src/modules/institutes/employees/`, mounted at `/v1/institutes/:instituteId/employees`):
    - `GET /`, `GET /:employeeId`, `POST /`, `PATCH /:employeeId`, `POST /:employeeId/deactivate`, `POST /:employeeId/reactivate`, `POST /:employeeId/terminate`, `POST /:employeeId/archive`.
  - Professor module (`src/modules/institutes/professors/`, mounted at `/v1/institutes/:instituteId/professors`):
    - `GET /`, `GET /:professorId`, `POST /`, `PATCH /:professorId`, `POST /:professorId/deactivate`, `POST /:professorId/reactivate`, `POST /:professorId/archive`.
- Out of scope:
  - Payroll, employee attendance, leave management, professor subject assignments (`academic_professor_subjects`), batch assignments (`academic_professor_batch_assignments`), and lecture scheduling.

## Contracts (only applicable entries)
- Employee/professor pagination totals describe the authorized filtered dataset even when no page records are returned. Authenticated direct table writes are forbidden, including column grants; supported mutations use the existing RPCs.
- API:
  - `GET /v1/institutes/:instituteId/employees` -> `200 { data: { employees }, pagination }`
  - `GET /v1/institutes/:instituteId/employees/:employeeId` -> `200 { data: { employee } }`
  - `POST /v1/institutes/:instituteId/employees` -> `201 { data: { employee } }`
  - `PATCH /v1/institutes/:instituteId/employees/:employeeId` -> `200 { data: { employee } }`
  - `POST /v1/institutes/:instituteId/employees/:employeeId/deactivate` -> `200 { data: { employee } }`
  - `POST /v1/institutes/:instituteId/employees/:employeeId/reactivate` -> `200 { data: { employee } }`
  - `POST /v1/institutes/:instituteId/employees/:employeeId/terminate` -> `200 { data: { employee } }`
  - `POST /v1/institutes/:instituteId/employees/:employeeId/archive` -> `200 { data: { employee } }`
  - `GET /v1/institutes/:instituteId/professors` -> `200 { data: { professors }, pagination }`
  - `GET /v1/institutes/:instituteId/professors/:professorId` -> `200 { data: { professor } }`
  - `POST /v1/institutes/:instituteId/professors` -> `201 { data: { professor } }`
  - `PATCH /v1/institutes/:instituteId/professors/:professorId` -> `200 { data: { professor } }`
  - `POST /v1/institutes/:instituteId/professors/:professorId/deactivate` -> `200 { data: { professor } }`
  - `POST /v1/institutes/:instituteId/professors/:professorId/reactivate` -> `200 { data: { professor } }`
  - `POST /v1/institutes/:instituteId/professors/:professorId/archive` -> `200 { data: { professor } }`
- Auth/authorization:
  - Enforces `requireInstituteAuth`, `requireInstituteContext`, `requireActiveSubscription` (for mutations), `employees.read` / `employees.manage` / `professors.read` / `professors.manage`, `members.manage` (when creating a new member atomically), `roles.manage` (when assigning roles on atomic member creation), branch-scope isolation, and primary-owner protection.
  - Rejects cross-institute `member_id` attachments (`404 MEMBER_NOT_FOUND`).
  - `employees.limit` is enforced atomically (`FOR UPDATE` on `institutes`) on employee creation and reactivation (`inactive` -> `active`), while external professors do not consume `employees.limit`.
- Data:
  - Reuses `institute_members`, `institute_employees`, `institute_professors`, `institute_permissions`, `institute_roles`, `institute_member_roles`, `institute_member_branches`.
  - Lifecycle transitions:
    - Employees: `active` <-> `inactive`, `active`/`inactive` -> `terminated`, `active`/`inactive`/`terminated` -> `archived` (`terminated` and `archived` cannot be updated or reactivated; `archived` is terminal).
    - Professors: `active` <-> `inactive`, `active`/`inactive` -> `archived` (`archived` is terminal).
  - Status changes on employees or professors do not mutate `institute_members`, `institute_auth`, sessions, invitations, or unrelated profiles.

## Acceptance criteria & verification
| ID | Observable result | Test / evidence | Status |
| --- | --- | --- | --- |
| AC-01 | Migration registers `employees.read` / `professors.read`, tightens RLS, adds lifecycle triggers, and adds atomic RPCs | Rolled-back `psql` dry-run + applied `20261203235000` via `supabase db push` to `ghgspbdhbwkqrkcagtvo` | Verified |
| AC-02 | Employee create (new member atomic & existing member), code generation, date validation, lifecycle transitions, search/filter/pagination, and concurrent `employees.limit` enforcement on create & reactivate work end-to-end | `tests/institute-employees-professors.unit.test.ts`, `tests/institute-employees-professors.integration.test.ts` | Verified |
| AC-03 | Professor create (new member atomic & existing member), dual employee+professor profiles, external professors exempt from `employees.limit`, nonnegative experience validation, lifecycle transitions, and search/filter/pagination work end-to-end | `tests/institute-employees-professors.unit.test.ts`, `tests/institute-employees-professors.integration.test.ts` | Verified |
| AC-04 | Lifecycle independence (employee/professor deactivation/termination/archival leaves CRM access & unrelated profiles intact), authorization (`employees.*`, `professors.*`, `members.manage`, branch scope, owner protection), cross-tenant isolation, and Supabase RLS hold | `tests/institute-employees-professors.integration.test.ts` | Verified |
| AC-05 | `typecheck`, `lint`, `build`, and sequential `vitest` suite pass | `npm run typecheck && npm run lint && npm run build && npx vitest run --fileParallelism=false` (`19/19` files, `71/71` tests) | Verified |

## Plan / checkpoints
- [x] Author feature spec
- [x] Author, dry-run, and apply migration `20261203235000_institute_employees_and_professors.sql` and regenerate `src/types/supabase.ts`
- [x] Implement `src/modules/institutes/employees/` and `src/modules/institutes/professors/` and mount routes
- [x] Write unit and sequential live Supabase integration tests
- [x] Run `typecheck`, `lint`, `build`, and full sequential `vitest` suite, and update documentation & `STATE.md`

