# StudentConnect — Backend API

**StudentConnect** is a multi-tenant SaaS ERP platform backend designed for coaching institutes, junior colleges, and educational institutions (initially tailored for Maharashtra, India, and scaling nationwide). It centralizes core administrative operations including institute onboarding, branch management, student admissions, batch scheduling, fee collection, receipt generation, and financial reporting.

The backend is built as an **Express 5 modular monolith** with strict TypeScript, Zod schema validation at all boundaries, structured Pino logging, and Supabase (PostgreSQL with Row Level Security) for verifiable tenant isolation.

---

## Tech Stack

| Layer               | Technology         | Details                                                               |
| ------------------- | ------------------ | --------------------------------------------------------------------- |
| **Runtime**         | Node.js            | `>= 22` (ES Modules)                                                  |
| **Framework**       | Express 5          | `express@^5.0.0` with native async handler error propagation          |
| **Language**        | TypeScript         | `typescript@^5.0.0` with strict type checking                         |
| **Database & Auth** | Supabase           | PostgreSQL with Row Level Security (RLS) + Supabase Auth (JWT)        |
| **Validation**      | Zod                | `zod@^4.0.0` for request parameters, query, body, and env schemas     |
| **Logging**         | Pino               | `pino@^9.0.0` structured JSON logging with request correlation IDs    |
| **Security**        | Helmet & CORS      | `helmet@^8.0.0`, `cors@^2.8.5`                                        |
| **Security & Auth** | Argon2id & Cookie  | `argon2@^0.45.2`, `cookie-parser@^1.4.7` (HttpOnly, Secure, SameSite) |
| **Testing**         | Vitest & Supertest | `vitest@^3.0.0`, `supertest@^7.0.0`                                   |
| **Dev Tooling**     | tsx & ESLint       | `tsx@^4.0.0` live reloader, `eslint@^9.0.0` (flat config)             |

---

## Architecture & Tenancy Model

The application follows an explicit layered contract:

```
HTTP Request
  └─► Global Middleware (Helmet, CORS, Request ID, JSON Body Parser)
        └─► Route Registration (/v1/<module>)
              └─► Authentication Middleware (requireAuth via Supabase JWT)
                    └─► Tenant Resolution & RBAC (requireTenant, requireRole)
                          └─► Controller (Input parsing via Zod)
                                └─► Service (Domain policies & business logic)
                                      └─► Repository (User-scoped Supabase client)
                                            └─► PostgreSQL (Enforced by Row Level Security)
```

- **Multi-Tenant Isolation (Decision D-002):** A pooled shared database architecture where all tenant data tables contain an `institute_id UUID NOT NULL REFERENCES institutes(id)`. Tenant access is enforced via non-bypassable PostgreSQL Row Level Security (RLS) policies.
- **Tenant Context (`requireTenant`):** Resolves the tenant from verified user memberships. Multi-institute users select the active tenant via the `x-institute-id` header.
- **Role-Based Access Control (`requireRole`):** Enforces permissions across roles: `institute_admin`, `branch_admin`, `teacher`, `staff`, and `student`.
- **User-Scoped Database Client:** Repositories use per-request Supabase clients initialized with the caller's JWT bearer token so that PostgreSQL RLS policies evaluate against `auth.uid()`.
- **Consistent Response Envelopes:**
  - Success: `{ "data": ... }` or `{ "data": ..., "pagination": ... }`
  - Error: `{ "error": { "code": "...", "message": "..." } }`
  - Traceability: Every request is assigned or preserves an `X-Request-ID` header.

---

## Implemented Features

### 1. CRM Authentication & Identity System (`/v1/auth`, `/v1/platform`, `/v1/staff`)

- **Single CRM Login:** Centralized CRM login at `/login` via Employee Login ID or Email + Password (no institute code required on login form).
- **Immutable Human-Readable Codes:**
  - Institute Code: `[2-letter initials][3-letter city code][city sequence]` (e.g. `ACPUN001`, `BFPUN002`, `ACMUM001`).
  - Employee Login ID: `[Institute Code]E[Employee Sequence]` (e.g. `ACPUN001E001`, `ACPUN001E002`).
  - Concurrency-safe atomic allocation in PostgreSQL; sequences expand past 999 to 1000 without truncation and are never recycled.
- **Password Security:** Argon2id with strict policy (min 15 chars, passphrases permitted, common passwords blacklist check).
- **Opaque Server-Side Sessions:** SHA-256 hashed session secrets stored in `auth_sessions`, issued via HttpOnly/Secure/SameSite cookies (`sc_session`) with Bearer fallback for API clients; idle (8h) and absolute (24h) timeouts with revocation.
- **Multi-Institute Identity:** Single user identity supporting multiple independent institute memberships; multi-membership email login returns selection flow.
- **Platform Administration (Super Admin only):**
  - Institute Provisioning: `POST /v1/platform/institutes` (atomic institute, admin, main branch, and academic year creation).
  - Institute Lifecycle: `GET /v1/platform/institutes`, `GET /v1/platform/institutes/:id`, `PATCH /v1/platform/institutes/:id`, suspend (`POST .../suspend`), and reactivate (`POST .../reactivate`).
  - City Registry: `GET /v1/platform/cities` and `POST /v1/platform/cities`.
  - Resend Admin Invitation: `POST /v1/platform/institutes/:id/admin-invitation`.
- **Institute Staff Management:**
  - Staff Invitations: `POST /v1/staff/invitations` (allocates next sequential employee ID, e.g. `ACPUN001E002`).
  - Directory & Profile: `GET /v1/staff` and `GET /v1/staff/:id`.
  - Staff Updates: `PATCH /v1/staff/:id` (role updates never regenerate employee login IDs).
  - Suspension & Lifecycle: `POST /v1/staff/:id/suspend`, `POST /v1/staff/:id/reactivate`, `POST /v1/staff/:id/resend-invitation`.
- **Public & Authenticated Auth Routes:**
  - `POST /v1/auth/login`, `POST /v1/auth/invitations/accept`, `POST /v1/auth/password/forgot`, `POST /v1/auth/password/reset`.
  - `GET /v1/auth/me`, `GET /v1/auth/sessions`, `DELETE /v1/auth/sessions/:id`, `POST /v1/auth/switch-institute`, `POST /v1/auth/password/change`, `POST /v1/auth/logout`, `POST /v1/auth/logout-all`.

### 2. Foundation & Multi-Tenancy

- **Health Check:** `GET /health` (liveness and basic diagnostics).
- **Identity Check:** `GET /v1/me` (verifies Supabase Auth token and returns authenticated user details).
- **Institute Onboarding:** `POST /v1/institutes/onboard` (atomically creates the institute, default main branch, initial academic year, and owner admin membership via database RPC).
- **Institute Management:** `GET /v1/institutes/current` and `PATCH /v1/institutes/current` for profile and settings updates.
- **Branch Management:** `GET /v1/branches` and `POST /v1/branches` for multi-branch institute setups.

### 3. Student Management (`/v1/classes`, `/v1/batches`, `/v1/students`)

- **Classes / Courses:** `GET /v1/classes`, `POST /v1/classes`, `GET /v1/classes/:id`.
- **Batches:** `GET /v1/batches`, `POST /v1/batches` (with capacity tracking and schedule times), `GET /v1/batches/:id`.
- **Student Admissions:** `POST /v1/students/admit` (enforces unique institute-scoped admission numbers, validates personal and guardian info, and supports optional initial batch enrollment).
- **Student Directory & Profiles:** `GET /v1/students` (with search, batch filter, status filter, and pagination), `GET /v1/students/:id`, and `PATCH /v1/students/:id`.
- **Batch Enrollment:** `POST /v1/students/:id/enroll` and `DELETE /v1/students/:id/enroll/:batchId`.
- **Student ID Card:** `GET /v1/students/:id/id-card` (returns formatted student and institute metadata for digital or printable ID cards).

### 4. Fees Management (`/v1/fees`)

- **Fee Structures:** `GET /v1/fees/structures`, `POST /v1/fees/structures` (with component breakdown such as Tuition, Lab, Exam fees), `GET /v1/fees/structures/:id`.
- **Student Fee Allocations:** `POST /v1/fees/allocations` (allocates a structure to a student, applies custom discounts, and generates installment schedules with due dates).
- **Student Fee Profiles:** `GET /v1/fees/students/:studentId` (complete fee history, allocations, installments, payment records, and remaining balances).
- **Fee Collections & Payments:** `POST /v1/fees/payments` (records payments across cash, UPI, card, net banking, or cheque; automatically calculates remaining dues and updates installment statuses).
- **Payment History & Receipts:** `GET /v1/fees/payments` (paginated payment history) and `GET /v1/fees/payments/:id/receipt` (formatted receipt payload).
- **Pending Fees Monitoring:** `GET /v1/fees/pending` (filters students with unpaid or partially paid dues).
- **Revenue Summary Reports:** `GET /v1/fees/reports/summary` (aggregates total expected, collected, and outstanding revenue).

### 5. Attendance Management (`/v1/attendance`)

- **Dynamic QR Sessions:** `POST /v1/attendance/sessions` (creates attendance sessions with rotating cryptographic tokens).
- **Token Rotation:** `POST /v1/attendance/sessions/:id/qr` (rotates QR token with configurable expiry window).
- **Session Closing:** `POST /v1/attendance/sessions/:id/close` (finalizes session and logs summary statistics).
- **Student Check-In:** `POST /v1/attendance/check-in` (scans QR token and validates institute, batch, and time validity).
- **Bulk Manual Marking:** `POST /v1/attendance/sessions/:id/mark-batch` (marks entire batch present, absent, or late).
- **Student Attendance History:** `GET /v1/attendance/students/:studentId` (complete attendance logs and attendance percentage calculation).
- **Batch Reports:** `GET /v1/attendance/reports/batch` (batch attendance performance and rate analysis).

### 6. Academic Management (`/v1/academics`)

- **Question Bank:** `POST /v1/academics/questions`, `GET /v1/academics/questions`, `GET /v1/academics/questions/:id`, `PATCH /v1/academics/questions/:id`, `DELETE /v1/academics/questions/:id` (supports MCQ single/multiple choice with option verification, numerical, and descriptive questions with subject/difficulty filters).
- **Exam Lifecycle & Scheduling:** `POST /v1/academics/exams`, `GET /v1/academics/exams`, `GET /v1/academics/exams/:id`, `PATCH /v1/academics/exams/:id` (supports practice, mock_test, unit_test, midterm, and final exams with duration, total marks, passing marks, and status transitions: draft, published, ongoing, completed, cancelled).
- **Exam Question Composition:** `POST /v1/academics/exams/:id/questions`, `GET /v1/academics/exams/:id/questions`, `DELETE /v1/academics/exams/:id/questions/:questionId` (links questions to exams with custom sectional marking and negative marking weights).
- **Results, Evaluation & Scoring:** `POST /v1/academics/exams/:id/results`, `GET /v1/academics/exams/:id/results` (records student marks, calculates percentage, assigns letter grades A+ to F, flags pass/fail, and computes dense ranks).
- **Student Scorecards:** `GET /v1/academics/students/:studentId/results` (aggregates complete student exam history with cumulative average percentage and overall grade).
- **Academic Analytics & Reports:** `GET /v1/academics/reports/exams/:id` (cohort metrics: highest score, lowest score, average score, pass percentage, and grade distribution) and `GET /v1/academics/reports/batches/:batchId` (batch-level performance metrics across all evaluations).

---

## Project Structure

```
├── docs/                       # Project documentation, architecture, decisions, and feature specs
│   ├── ARCHITECTURE.md         # Layer contracts, request lifecycle, and backend conventions
│   ├── DECISIONS.md            # Architecture Decision Records (ADRs)
│   ├── PROJECT.md              # Product requirements, scope, and user personas
│   ├── STATE.md                # Live snapshot of verified progress and current tasks
│   └── features/               # Detailed specification documents per feature
├── src/
│   ├── app.ts                  # Express application factory & global middleware assembly
│   ├── server.ts               # HTTP server bootstrap & graceful termination handlers
│   ├── config/
│   │   └── env.ts              # Zod-validated environment configuration
│   ├── middleware/             # Dedicated cross-cutting HTTP middlewares
│   │   ├── auth.middleware.ts  # Session token extraction & verification
│   │   ├── error.middleware.ts # Centralized AppError and ZodError handling
│   │   ├── rbac.middleware.ts  # Role-based access control (requireRole, requireSuperAdmin)
│   │   └── tenant.middleware.ts# Multi-tenant context extraction & resolution
│   ├── modules/
│   │   ├── academics/          # Question bank, exams, results, and performance analytics
│   │   ├── attendance/         # Dynamic QR sessions, check-in, and attendance reports
│   │   ├── auth/               # CRM authentication, sessions, and password management
│   │   ├── fees/               # Fees management (structures, allocations, payments, receipts)
│   │   ├── identity/           # Identity generators and helpers
│   │   ├── institutes/         # Institute onboarding and branches
│   │   ├── platform/           # Platform Super Admin (cities registry, institute provisioning)
│   │   ├── staff/              # Institute staff onboarding and invitations
│   │   └── students/           # Courses, batches, admissions, and ID cards
│   └── shared/
│       ├── auth.ts             # Backward-compatible auth re-exports
│       ├── errors.ts           # Centralized errors re-exports
│       ├── express.d.ts        # Typed Express Request extensions (auth, tenant context)
│       ├── logger.ts           # Pino structured logger instance
│       ├── supabase.ts         # Request-scoped and admin Supabase client factories
│       └── tenant.ts           # Tenant resolution re-exports
├── supabase/
│   └── migrations/             # SQL migrations defining tables, RPCs, and RLS policies
│       ├── 20261123000000_foundation_multitenancy.sql
│       ├── 20261123000001_student_management.sql
│       ├── 20261123000002_fees_management.sql
│       ├── 20261123000003_attendance_management.sql
│       ├── 20261123000004_auth_institute_identity.sql
│       └── 20261123000005_academic_management.sql
├── tests/                      # Automated Vitest test suites (133 tests across 12 suites)
│   ├── academics.test.ts       # Question bank, exams, results, scorecards, and reports
│   ├── app.test.ts             # Health check, 404, and middleware tests
│   ├── attendance.test.ts      # Dynamic QR check-in and attendance reports
│   ├── auth.test.ts            # CRM authentication, sessions, and password flows
│   ├── fees.test.ts            # Fee structures, allocations, payments, receipts, and summaries
│   ├── identity-generators.test.ts # Initials, sequence formatting, and code validation
│   ├── institutes.test.ts      # Onboarding, profile, and branch tests
│   ├── platform-provisioning.test.ts # Platform Super Admin institute provisioning
│   ├── staff-onboarding.test.ts# Institute staff invitation and lifecycle tests
│   ├── students.test.ts        # Classes, batches, admissions, and ID card tests
│   ├── tenant-security-audit.test.ts # Cross-tenant isolation and security audit tests
│   └── tenant.test.ts          # Tenant resolution, header handling, and RBAC tests
├── package.json
└── tsconfig.json
```

---

## Environment Variables

Copy `.env.example` to `.env` and configure the following variables:

| Variable                    | Required    | Default       | Description                                                                                                                                                                        |
| --------------------------- | ----------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                  | No          | `development` | Runtime environment (`development`, `test`, `production`).                                                                                                                         |
| `PORT`                      | No          | `3001`        | HTTP port for the Express application.                                                                                                                                             |
| `LOG_LEVEL`                 | No          | `info`        | Pino log level (`fatal`, `error`, `warn`, `info`, `debug`, `trace`, `silent`).                                                                                                     |
| `CORS_ORIGINS`              | No          | `""`          | Comma-separated list of allowed CORS origins (e.g. `http://localhost:3000`).                                                                                                       |
| `SUPABASE_URL`              | For Auth/DB | `""`          | URL of your Supabase project (e.g. `https://xyzcompany.supabase.co`).                                                                                                              |
| `SUPABASE_PUBLISHABLE_KEY`  | For Auth/DB | `""`          | Supabase anon/publishable key used to initialize user-scoped RLS clients.                                                                                                          |
| `SUPABASE_SERVICE_ROLE_KEY` | Optional    | `""`          | Supabase service-role key. **Strictly reserved** for isolated platform-level administrative tasks (e.g. onboarding). Never used for ordinary tenant queries or exposed to clients. |

---

## Getting Started

### Prerequisites

- **Node.js**: `>= 22.0.0`
- **npm**: `>= 10.0.0`
- **Supabase**: A Supabase instance (cloud project or local CLI) for running PostgreSQL migrations and Supabase Auth.

### 1. Installation

```bash
git clone <repository-url>
cd agentic-express-supabase
npm install
```

### 2. Configure Environment

```bash
cp .env.example .env
# Edit .env with your Supabase credentials and desired port
```

### 3. Database Migrations

Apply the migrations in `supabase/migrations/` in sequential order via the Supabase CLI or SQL Editor:

```bash
# Using Supabase CLI (if configured)
supabase db push

# Or apply migrations directly:
# 1. 20261123000000_foundation_multitenancy.sql
# 2. 20261123000001_student_management.sql
# 3. 20261123000002_fees_management.sql
```

### 4. Running the Application

```bash
# Start development server with hot-reload
npm run dev

# The server starts at http://localhost:3001
# Verify health check:
curl http://localhost:3001/health
```

---

## Available Commands

| Command              | Description                                                                 |
| -------------------- | --------------------------------------------------------------------------- |
| `npm run dev`        | Starts the development server using `tsx watch` with hot reloading.         |
| `npm run build`      | Compiles TypeScript into JavaScript in `dist/` using `tsconfig.build.json`. |
| `npm start`          | Runs the compiled production server from `dist/server.js`.                  |
| `npm run typecheck`  | Validates TypeScript types across the project (`tsc --noEmit`).             |
| `npm run lint`       | Runs ESLint to check for linting errors and code style issues.              |
| `npm test`           | Executes the Vitest test suite once.                                        |
| `npm run test:watch` | Starts Vitest in interactive watch mode for TDD.                            |

---

## Testing & Verification

The project includes unit and integration tests covering the HTTP routes, validation rules, service logic, and tenant security barriers:

- **133 tests** across 12 suites (`academics.test.ts`, `attendance.test.ts`, `auth.test.ts`, `identity-generators.test.ts`, `platform-provisioning.test.ts`, `staff-onboarding.test.ts`, `tenant-security-audit.test.ts`, `students.test.ts`, `fees.test.ts`, `institutes.test.ts`, `tenant.test.ts`, `app.test.ts`).
- Verification checks:
  ```bash
  npm run typecheck  # Strict TypeScript verification
  npm run lint       # ESLint rules check
  npm test           # Full Vitest suite run
  ```

---

## Development & AI Workflow

This repository adheres to the durable context contracts documented in `AGENTS.md`:

- `docs/PROJECT.md`: Source of truth for product goals, personas, and scope.
- `docs/ARCHITECTURE.md`: Architecture standards, layering rules, and conventions.
- `docs/STATE.md`: Live snapshot of verified work, active tasks, and blockers.
- `docs/DECISIONS.md`: Log of architectural decisions (ADRs).
- `docs/features/`: Per-feature specifications and verification criteria.
