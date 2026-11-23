# Feature: auth-institute-identity

- **Status:** Complete (Verified: 111/111 passing tests across all test suites)
- **Branch:** feat/auth-institute-identity
- **Owner/session:** Authentication & Institute Identity System Implementation
- **Specification:** "StudentConnect — Authentication & Institute Identity System"

## Goal & scope
- **Outcome:** Implement a secure, multi-tenant CRM authentication and institute identity system for StudentConnect using Supabase PostgreSQL (not Supabase Auth).
- **In scope:**
  - City registry and atomic, concurrency-safe institute code generation (`[initials][city_code][city_sequence]`, e.g. `ACPUN001`).
  - Employee sequence and immutable login ID generation (`[institute_code]E[seq]`, e.g. `ACPUN001E001`).
  - Global user identities and multi-institute membership model with one active tenant context per session.
  - Password security using Argon2id (min 15 chars, max 128 chars, passphrase-friendly, blacklist protection).
  - Opaque server-side session management (`auth_sessions`), SHA-256 hashed token storage, HttpOnly/Secure/SameSite cookies and Bearer fallback, idle (8h) and absolute (24h) timeouts, revocation.
  - Public authentication endpoints: `/v1/auth/login`, `/v1/auth/invitations/accept`, `/v1/auth/password/forgot`, `/v1/auth/password/reset`.
  - Authenticated user endpoints: `/v1/auth/me`, `/v1/auth/logout`, `/v1/auth/logout-all`, `/v1/auth/sessions`, `/v1/auth/sessions/:id`, `/v1/auth/password/change`, `/v1/auth/institutes`, `/v1/auth/switch-institute`.
  - Platform Super Admin endpoints: `/v1/platform/institutes`, `/v1/platform/institutes/:id`, suspend/reactivate, admin invitation resend, cities registry.
  - Institute Staff onboarding endpoints: `/v1/staff/invitations`, `/v1/staff`, `/v1/staff/:id`, suspend/reactivate, resend invitation.
  - Hostname tenant resolution support for future subdomains (`institute_domains`).
  - Security audit logging (`auth_audit_logs`).
  - Comprehensive automated tests covering all 7 test categories in Section 17 of the specification.
- **Out of scope:**
  - Student Portal authentication (designed separately).
  - Public self-registration (CRM accounts are invitation-only).

## Contracts

### 1. HTTP Endpoints
- Public:
  - `POST /v1/auth/login` -> `{ identifier: string, password: string }`
  - `POST /v1/auth/invitations/accept` -> `{ token: string, password?: string }`
  - `POST /v1/auth/password/forgot` -> `{ identifier: string }`
  - `POST /v1/auth/password/reset` -> `{ token: string, newPassword: string }`
- Authenticated:
  - `POST /v1/auth/logout`
  - `POST /v1/auth/logout-all`
  - `GET /v1/auth/me`
  - `GET /v1/auth/sessions`
  - `DELETE /v1/auth/sessions/:id`
  - `POST /v1/auth/password/change` -> `{ currentPassword: string, newPassword: string }`
  - `GET /v1/auth/institutes`
  - `POST /v1/auth/switch-institute` -> `{ instituteId: string }`
- Platform Admin:
  - `POST /v1/platform/institutes` -> `{ name: string, cityId: string, adminFullName: string, adminEmail: string, initials?: string }`
  - `GET /v1/platform/institutes`
  - `GET /v1/platform/institutes/:id`
  - `PATCH /v1/platform/institutes/:id`
  - `POST /v1/platform/institutes/:id/suspend`
  - `POST /v1/platform/institutes/:id/reactivate`
  - `POST /v1/platform/institutes/:id/admin-invitation`
- Staff:
  - `POST /v1/staff/invitations` -> `{ fullName: string, email: string, role: string, branchId?: string }`
  - `GET /v1/staff`
  - `GET /v1/staff/:id`
  - `PATCH /v1/staff/:id`
  - `POST /v1/staff/:id/suspend`
  - `POST /v1/staff/:id/reactivate`
  - `POST /v1/staff/:id/resend-invitation`

## Acceptance Criteria & Test Evidence
| ID | Requirement / Scenario | Test File | Status |
| --- | --- | --- | --- |
| AC-01 | City registry & atomic institute code generation (`ACPUN001`, `BFPUN002`, `ACMUM001`) | `tests/identity-generators.test.ts`, `tests/platform-provisioning.test.ts` | Verified |
| AC-02 | Atomic employee login ID generation (`ACPUN001E001`, `ACPUN001E002`), non-truncation past 999 | `tests/identity-generators.test.ts`, `tests/staff-onboarding.test.ts` | Verified |
| AC-03 | Argon2id password security (min 15 chars, passphrases, common passwords blacklist) | `tests/auth.test.ts` | Verified |
| AC-04 | Opaque server-side sessions (`auth_sessions`), SHA-256 hashed storage, cookies & Bearer, revocation | `tests/auth.test.ts` | Verified |
| AC-05 | Multi-institute tenant resolution, unambiguous auto-select, selection flow, institute switching | `tests/auth.test.ts`, `tests/tenant-security-audit.test.ts` | Verified |
| AC-06 | Platform Super Admin provisioning, lifecycle, city registry, resend invitations | `tests/platform-provisioning.test.ts` | Verified |
| AC-07 | Staff onboarding, RBAC permissions, role update without ID change, multi-institute linking | `tests/staff-onboarding.test.ts` | Verified |
| AC-08 | Cross-tenant isolation, hostname domain resolution, immediate suspension blocking, audit logging | `tests/tenant-security-audit.test.ts` | Verified |

