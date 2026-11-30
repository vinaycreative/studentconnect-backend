# StudentConnect — Backend API

**StudentConnect** is a backend API platform designed for coaching institutes, junior colleges, and educational institutions.

The backend is built on an **Express 5 modular monolith** foundation with strict TypeScript, Zod boundary validation, structured Pino logging, and Supabase client infrastructure.

---

## Current Status: Clean Foundation

The backend has been reset to a clean, minimal, and verified foundation. Previous prototype business implementations, old identity endpoints, legacy auth/tenant middleware, and provisional database migrations have been removed.

The repository is prepared for domain implementation following separate, finalized product requirements and logical database architecture planning.

---

## Tech Stack

| Layer | Technology | Details |
| --- | --- | --- |
| **Runtime** | Node.js | `>= 22` (ES Modules) |
| **Framework** | Express 5 | `express@^5.0.0` with native async handler error propagation |
| **Language** | TypeScript | `typescript@^5.0.0` with strict type checking |
| **Database Client** | Supabase | `@supabase/supabase-js@^2.0.0` |
| **Validation** | Zod | `zod@^4.0.0` for environment and boundary validation |
| **Logging** | Pino | `pino@^9.0.0` structured JSON logging with request correlation IDs |
| **Security** | Helmet & CORS | `helmet@^8.0.0`, `cors@^2.8.5` |
| **Testing** | Vitest & Supertest | `vitest@^3.0.0`, `supertest@^7.0.0` |
| **Dev Tooling** | tsx & ESLint | `tsx@^4.0.0` live reloader, `eslint@^9.0.0` (flat config) |

---

## Repository Boundaries

```
src/
├── config/              # Environment schema parsing and configuration
│   └── env.ts
├── middleware/          # Reusable HTTP middleware
│   ├── error.middleware.ts  # Centralized error handler and AppError
│   └── index.ts
├── modules/             # Business modules (empty; reserved for domain implementation)
│   └── .gitkeep
├── shared/              # Cross-cutting infrastructure and utilities
│   ├── errors.ts        # Re-export of error middleware
│   ├── express.d.ts     # Express typing extensions
│   ├── logger.ts        # Pino logger instance
│   └── supabase.ts      # Supabase client factory
├── app.ts               # Express application composition and global middleware
└── server.ts            # Server bootstrap and graceful shutdown lifecycle
docs/
├── AI_RULES.md          # Core agent rules and protected change boundaries
├── ARCHITECTURE.md      # Backend architecture conventions and file contracts
├── CHANGELOG.md         # Meaningful completed changes
├── DECISIONS.md         # Persistent architectural and scope decisions
├── PROJECT.md           # Product understanding and scope alignment
├── STATE.md             # Active snapshot of stage, branch, and verification
├── WORKFLOW.md          # AI-agent workflow and bootstrap phases
└── features/            # Feature implementation plans
    └── _TEMPLATE.md
supabase/
└── migrations/          # Database migrations (tracked via .gitkeep)
tests/
└── app.test.ts          # Foundation verification tests
```

---

## Foundational Capabilities

1. **Application Lifecycle (`src/app.ts`, `src/server.ts`):**
   - Clean Express 5 application factory.
   - Graceful shutdown handling on `SIGTERM` and `SIGINT`.
2. **Health Check (`GET /health`):**
   - Returns `{ data: { status: 'ok' } }`.
   - Propagates or generates `X-Request-ID` correlation header.
3. **Structured Logging (`src/shared/logger.ts`):**
   - High-performance Pino logger with sensitive header and token redactions.
4. **Environment Validation (`src/config/env.ts`):**
   - Strict Zod schema validation on application startup.
5. **Centralized Error Handling (`src/middleware/error.middleware.ts`):**
   - Maps operational `AppError` to HTTP status codes.
   - Maps `ZodError` to `400 VALIDATION_ERROR`.
   - Catches unhandled errors as `500 INTERNAL_ERROR` while protecting internal error details.
6. **Unknown Route Catch-all:**
   - Safe 404 response with stable `{ error: { code: 'NOT_FOUND', message: 'Route not found' } }`.

---

## Development Commands

```bash
# Start local development server with hot reload
npm run dev

# Run TypeScript type check
npm run typecheck

# Run linter
npm run lint

# Build production output to dist/
npm run build

# Run Vitest test suite
npm test
```
