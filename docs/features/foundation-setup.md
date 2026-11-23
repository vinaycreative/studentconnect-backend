# Feature: foundation-setup

- **Status:** Complete (Stage 2: Foundation Setup complete and verified locally)
- **Branch:** main
- **Owner/session:** Bootstrap Stage 2 (Foundation Setup)

## Goal & scope
- **Outcome:** Establish the core multi-tenant data architecture, RLS security policies, tenant middleware, and institute onboarding flow for StudentConnect.
- **In scope:**
  - Multi-tenant database migration (`institutes`, `branches`, `academic_years`, `user_profiles`, `institute_memberships`) with PostgreSQL RLS.
  - Tenant context middleware (`requireTenant`) resolving institute identity from verified Supabase Auth JWT and `x-institute-id` header or single membership default.
  - Role-based authorization middleware (`requireRole`).
  - Institute onboarding endpoint: `POST /v1/institutes/onboard` (creates institute, default main branch, current academic year, and initial admin membership).
  - Institute profile and branch endpoints: `GET /v1/institutes/current`, `PATCH /v1/institutes/current`, `GET /v1/branches`, `POST /v1/branches`.
  - Extended app routing mounting `/v1` endpoints.
- **Out-of-scope (deferred to subsequent modules):**
  - Student admissions, fee collection, QR attendance, examinations (Milestone 2+).
  - Background workers (BullMQ/Redis) and SMS/WhatsApp notifications.
  - Cloudflare R2 direct uploads (deferred until media upload endpoint).

## Contracts

### 1. HTTP Boundaries & Endpoints
- `POST /v1/institutes/onboard`:
  - Auth: `requireAuth`
  - Body: `{ name: string, slug: string, phone?: string, email?: string, address?: object, mainBranchName?: string }`
  - Output: `201 Created` with `{ data: { institute_id, branch_id, academic_year_id, membership_id } }`
- `GET /v1/institutes/current`:
  - Auth: `requireAuth`, `requireTenant`
  - Output: `200 OK` with `{ data: Institute }`
- `PATCH /v1/institutes/current`:
  - Auth: `requireAuth`, `requireTenant`, `requireRole(['institute_admin'])`
  - Body: `{ name?: string, phone?: string, email?: string, address?: object, settings?: object }`
  - Output: `200 OK` with `{ data: Institute }`
- `GET /v1/branches`:
  - Auth: `requireAuth`, `requireTenant`
  - Output: `200 OK` with `{ data: Branch[] }`
- `POST /v1/branches`:
  - Auth: `requireAuth`, `requireTenant`, `requireRole(['institute_admin'])`
  - Body: `{ name: string, code: string, address?: object }`
  - Output: `201 Created` with `{ data: Branch }`

### 2. Auth & Multi-Tenant Authorization
- Bearer token verified via Supabase Auth (`getUser(token)`).
- `requireTenant` verifies that `auth.userId` is an active member of `institute_id`.
- Tenant context attached to `req.auth`:
  ```ts
  req.auth = {
    userId: string;
    email: string | null;
    instituteId?: string;
    branchId?: string | null;
    role?: 'institute_admin' | 'branch_admin' | 'teacher' | 'staff' | 'student';
    membershipId?: string;
    db: SupabaseClient; // user-scoped RLS client
  }
  ```

### 3. Data & RLS Contracts
- **`institutes`**: id, name, slug (unique), custom_domain, status, phone, email, address, settings, timestamps.
- **`branches`**: id, institute_id (FK), name, code, is_main, address, timestamps. UNIQUE(institute_id, code).
- **`academic_years`**: id, institute_id (FK), name, start_date, end_date, is_current, timestamps. UNIQUE(institute_id, name).
- **`user_profiles`**: id (FK auth.users), email, full_name, phone, avatar_url, timestamps.
- **`institute_memberships`**: id, institute_id (FK), user_id (FK), branch_id (FK), role, status, timestamps. UNIQUE(institute_id, user_id).
- **Atomic RPC:** `onboard_institute(p_name, p_slug, p_phone, p_email, p_address, p_main_branch_name)` guarantees atomic multi-table creation in a single transaction.
- **RLS Policies:** Non-bypassable policies enforced with `current_user_is_member()` and `current_user_is_admin()` security definer helpers.

## Acceptance criteria & verification
| ID | Observable result | Test / evidence | Status |
| --- | --- | --- | --- |
| AC-01 | Baseline starter passes typecheck, lint, and unit tests | `npm test`, `npm run typecheck`, `npm run lint` pass | Done |
| AC-02 | SQL migration defines tables, constraints, indexes, atomic RPC, and RLS policies | `supabase/migrations/20261123000000_foundation_multitenancy.sql` | Done |
| AC-03 | Tenant context middleware resolves tenant and enforces role boundaries | `tests/tenant.test.ts` (7 passing tests) | Done |
| AC-04 | Institute onboarding creates institute, main branch, and admin membership atomically | `tests/institutes.test.ts` (9 passing tests) | Done |
| AC-05 | Cross-tenant isolation blocks reading or modifying another institute's data | Security negative tests in `tests/tenant.test.ts` & `tests/institutes.test.ts` | Done |

## Plan / checkpoints
- [x] Checkpoint 1: Project Understanding & Decision Lock (D-001 & D-002 approved)
- [x] Checkpoint 2: Baseline verification (`npm install`, linting, tests)
- [x] Checkpoint 3: Multi-tenant schema migration authoring
- [x] Checkpoint 4: Tenant middleware & RBAC implementation
- [x] Checkpoint 5: Institute onboarding module implementation
- [x] Checkpoint 6: Verification & Readiness report
