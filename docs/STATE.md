# Current State (snapshot, not history)

- **Project stage:** MILESTONE 1 — Core Modules & Auth Implementation
- **Foundation:** VERIFIED (Express 5 + TypeScript + Supabase; 111/111 tests passing, typecheck clean, lint clean)
- **Current task:** Authentication & Institute Identity System complete and verified
- **Branch:** feat/auth-institute-identity
- **Active feature document:** `docs/features/auth-institute-identity.md` (Complete)
- **Human approval pending:** No
- **Blockers:** None

## Verified
- Foundation Setup complete (`docs/features/foundation-setup.md`).
- Student Management complete (`docs/features/student-management.md`).
- Fees Management complete (`docs/features/fees-management.md`).
- Attendance Management complete (`docs/features/attendance-management.md`).
- CRM Authentication & Institute Identity System complete (`docs/features/auth-institute-identity.md`):
  - Database migration authored: `20261123000004_auth_institute_identity.sql`.
  - Identity generation: city initials, atomic city sequence (`ACPUN001`, `BFPUN002`), employee login IDs (`ACPUN001E001`, `ACPUN001E002`), non-truncating expansion beyond 999.
  - Password security: Argon2id password hashing, min 15 chars, passphrase support, common passwords blacklist.
  - Opaque server-side sessions: SHA-256 hashed token storage in `auth_sessions`, HttpOnly/Secure/SameSite cookies (`sc_session`) and Bearer header fallback, 8h idle and 24h absolute expiration, revocation.
  - Public authentication routes: `/v1/auth/login`, `/v1/auth/invitations/accept`, `/v1/auth/password/forgot`, `/v1/auth/password/reset`.
  - Authenticated user routes: `/v1/auth/me`, `/v1/auth/sessions`, `/v1/auth/switch-institute`, `/v1/auth/password/change`, `/v1/auth/institutes`, `/v1/auth/logout`, `/v1/auth/logout-all`.
  - Platform administration routes (Super Admin): `/v1/platform/cities`, `/v1/platform/institutes`, `/v1/platform/institutes/:id`, suspend, reactivate, admin invitation resend.
  - Staff onboarding routes (Institute Admin): `/v1/staff/invitations`, `/v1/staff`, `/v1/staff/:id`, update, suspend, reactivate, resend invitation.
  - Full test suite: **111/111 tests passing** (`npm test`), `npm run typecheck` clean, `npm run lint` clean, `npm run build` clean.

## Decisions / locked areas
- D-001: Express 5 modular monolith structure.
- D-002: Multi-tenant shared database with Supabase RLS isolation (`institute_id`).
- D-003: Standalone CRM Authentication & Tenant Identity System (Supabase PostgreSQL, Argon2id, Opaque Server Sessions, Cities & Sequences, Immutable Institute & Employee IDs).

## Exact next action
Proceed with next core business module: **Academic Management** (online exams, question management, exam scheduling, results & performance reports).
