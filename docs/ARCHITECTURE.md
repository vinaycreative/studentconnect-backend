# Backend Architecture

**Version:** 1.0
**Status:** Approved logical architecture; technical implementation pending.

This document defines backend structure, implementation patterns and technical boundaries. Business requirements belong in `domains/`, database definitions in `database/`, and approved architectural decisions in `DECISIONS.md`.

## 1. Foundation

- Node.js 22+, strict TypeScript, ES Modules and Express 5.
- Modular monolith with independent business domains.
- Supabase PostgreSQL with shared-schema multi-tenancy.
- Zod for boundary validation and environment configuration.
- Pino for structured logging.
- Vitest and Supertest for verification.
- Object storage for files and media.

Prefer existing utilities and lightweight implementations. Introduce dependencies, abstractions or infrastructure only when justified by an approved requirement.

## 2. Directory Structure

```text
src/
├── app.ts
├── server.ts
├── config/
├── middleware/
├── modules/
├── utils/

supabase/
└── migrations/
tests/
```

| Location               | Responsibility                                                      |
| ---------------------- | ------------------------------------------------------------------- |
| `app.ts`               | Express application construction, middleware and route registration |
| `server.ts`            | Server startup, shutdown and runtime lifecycle                      |
| `config/`              | Validated environment and infrastructure configuration              |
| `middleware/`          | Reusable HTTP request processing and access enforcement             |
| `modules/`             | Business capabilities and domain implementation                     |
| `supabase/migrations/` | Version-controlled database migrations                              |
| `tests/`               | Automated application, integration and security tests               |

Create files and directories only when required. Do not scaffold empty business modules.

## 3. Module Organization

Organize modules by business responsibility, not frontend application or database table.

Related capabilities may be grouped hierarchically:

```text
modules/
├── auth/
│   ├── institute/
│   ├── student/
│   └── platform/
├── institutes/
├── academic/
│   ├── courses/
│   ├── subjects/
│   └── batches/
├── students/
├── enquiries/
├── enrollments/
├── fees/
└── platform/
```

This structure is illustrative, not a mandatory scaffold.

One module may own multiple related tables. Do not create a module for every database entity.

### Module file contract

| File                      | Responsibility                             |
| ------------------------- | ------------------------------------------ |
| `<feature>.routes.ts`     | Route registration and middleware          |
| `<feature>.controller.ts` | HTTP input and response handling           |
| `<feature>.schema.ts`     | Zod contracts and inferred DTO types       |
| `<feature>.service.ts`    | Business rules, policies and orchestration |
| `<feature>.repository.ts` | Persistence, queries and data mapping      |
| `<feature>.types.ts`      | Independent domain types when necessary    |

Create only files that provide a distinct responsibility.

- Routes must not contain SQL or business policies.
- Controllers must not query the database directly.
- Services must not depend on Express request or response objects.
- Repositories must not make HTTP or business authorization decisions.
- Infer types from schemas or generated database types where appropriate.
- Avoid pass-through layers and unnecessary interfaces.
- Cross-module access must use intentional service interfaces rather than importing another module's repository.
- Prefer explicit dependencies over global mutable state or DI frameworks.

## 4. Request Lifecycle

```text
HTTP Request
  -> Global middleware
  -> Route matching
  -> Authentication, when required
  -> Request validation
  -> Tenant and branch context, when required
  -> Authorization and entitlement checks
  -> Controller
  -> Service
  -> Repository
  -> PostgreSQL
  -> HTTP Response
```

Middleware order depends on the endpoint's requirements. Validate inputs before using them for resource lookup or business decisions.

Services enforce resource-specific authorization and domain invariants that cannot be handled by generic middleware.

## 5. Middleware

Reusable HTTP middleware belongs in `src/middleware/`.

Responsibilities may include:

- Authentication and request identity.
- Tenant and branch context resolution.
- Permission and entitlement enforcement.
- Request validation.
- Request correlation IDs and logging.
- Rate limiting.
- Not-found handling.
- Centralized error handling.

Authentication business logic, credential management and session lifecycle belong in authentication modules, not middleware.

Register global middleware intentionally. The centralized error handler must be registered last.

Do not create duplicate middleware or wrappers for capabilities already supported by Express.

## 6. Authentication and Authorization

### Authentication boundaries

Maintain independent authentication contexts for:

- Platform administration.
- Institute CRM.
- Student Portal.

Credentials, sessions and token audiences must remain isolated. A credential or token accepted by one boundary must not automatically grant access to another.

Institute membership and student profiles are independent of authentication identity.

Authentication provider, credential storage, token issuance, recovery and session implementation require approved technical decisions before implementation.

### Authorization

Protected operations must evaluate applicable conditions:

1. Valid authenticated identity.
2. Active membership or authorized student profile.
3. Valid tenant context.
4. Required roles and permissions.
5. Branch and resource access.
6. Subscription status and feature entitlements.

Institute ownership does not bypass subscription restrictions or tenant boundaries.

Never trust caller-provided roles, institute IDs, branch IDs or student IDs without authorization.

Internal platform access to private institute records requires explicit, restricted and audited authorization.

## 7. Data and Tenancy

PostgreSQL is the authoritative business database.

- Use the approved shared-schema, multi-tenant architecture.
- Tenant-owned records carry `institute_id`.
- Branch identifiers are used only where operationally relevant.
- Enforce tenant-aware foreign keys and applicable RLS policies.
- Resolve tenant context from verified identity and authorized membership or profile.
- Scope tenant context safely to the database transaction or request.
- Never use privileged database credentials as a shortcut for ordinary tenant access.
- Use parameterized queries and explicit data projections.
- Follow approved database naming, data types, constraints and lifecycle rules.

The database access mechanism must support the approved authentication model, secure tenant isolation and atomic transactions.

The selected PostgreSQL client, Supabase access patterns and RLS context mechanism require technical approval.

Detailed schema definitions belong in `docs/database/`.

## 8. Transactions and Concurrency

Services define business transaction boundaries. Persistence implementations must execute related writes within the same actual database transaction.

Use atomic transactions for operations that modify multiple dependent records, including admissions, financial transactions, ownership changes and subscription transitions.

- Enforce critical invariants through database constraints and transactional validation.
- Protect concurrent operations that affect shared balances, capacity or usage limits.
- Use idempotency where repeated requests could duplicate business effects.
- Do not simulate transactions using independent sequential API calls.
- Preserve historical financial and academic records.
- Never perform irreversible external operations inside database transactions.

Use locking, isolation levels and retry strategies appropriate to the operation.

## 9. HTTP API Contracts

- Product routes use `/v1`.
- Health checks use `/health`.
- Validate request parameters, query strings and bodies with Zod.
- Pass validated and normalized values into business logic.
- Use bounded pagination, deterministic ordering and validated filters.
- Return explicit response fields instead of unrestricted database records.
- Preserve API compatibility unless a breaking change is approved.

### Response conventions

Success:

```json
{
  "data": {}
}
```

Paginated response:

```json
{
  "data": { "resource_plural": [] },
  "pagination": {}
}
```

Error:

```json
{
  "error": {
    "code": "ERROR_CODE",
    "message": "Human-readable message"
  }
}
```

Use consistent HTTP semantics:

| Status | Meaning                                    |
| ------ | ------------------------------------------ |
| 200    | Successful operation                       |
| 201    | Resource created                           |
| 204    | Successful operation without response body |
| 400    | Invalid request                            |
| 401    | Unauthenticated                            |
| 403    | Unauthorized operation                     |
| 404    | Resource not found                         |
| 409    | Business or resource conflict              |
| 429    | Rate limit exceeded                        |
| 500    | Unexpected server failure                  |

Define exact endpoint contracts in applicable feature specifications.

## 10. Errors and Logging

- Reuse the centralized application error contract.
- Map expected business failures to stable error codes.
- Allow Express 5 to propagate rejected asynchronous handlers.
- Do not introduce unnecessary async wrappers or duplicated try/catch logic.
- Return generic responses for unexpected internal failures.
- Use structured Pino logging and request correlation IDs.
- Never expose raw database errors, internal stacks, credentials or sensitive personal information.
- Redact authentication headers, secrets and sensitive request fields.

Operational logs and business audit records serve different purposes.

## 11. Shared Infrastructure

Shared infrastructure supports multiple business domains without owning their business policies.

### Files

Store file metadata in the approved shared file entity and actual content in object storage.

- Validate file type, size, ownership and access.
- Keep private files protected.
- Use controlled access URLs where appropriate.
- Explicitly approve public website assets.
- Never expose private files through public publication workflows.

### Background processing

- Use transactional outbox events for reliable business-event publication.
- Process external notifications and document generation outside business transactions.
- Support retry handling and idempotent consumers.
- Track user-visible imports, exports and long-running operations through shared background jobs.
- Scheduled operations must revalidate relevant business state before execution.

Milestone 06 uses PostgreSQL-backed outbox and communication workers. COM-BE-01 implements the physical shared outbox and transaction-aware enqueue helper. COM-BE-02 adds a separately runnable backend worker with atomic claims, leases, fencing and retries; business event handlers remain for later tasks. Future outbox records belong in the originating business transaction; delivery records are the durable send queue. Provider I/O occurs after commit. pg_cron may schedule database work, not external provider calls. Do not add a broker or microservice without demonstrated need and explicit approval.

### Audit

Record sensitive administrative, financial, academic and access changes in the appropriate audit domain.

Audit records must preserve actor, action, affected resource and relevant change context without exposing secrets.

## 12. External Integrations

Keep external providers behind focused adapters when a real integration requires them.

- Use validated environment configuration.
- Apply appropriate timeouts and bounded retries.
- Validate incoming webhook authenticity when applicable.
- Prevent duplicate provider events from repeating business effects.
- Do not let notification or document delivery failures invalidate committed business operations.
- Never introduce providers or SDKs without an approved requirement.

## 13. Testing and Verification

Use Vitest and Supertest following existing test conventions.

Cover relevant:

- Successful business operations.
- Request validation failures.
- Authentication and permission failures.
- Cross-tenant and unauthorized branch access.
- Financial and academic invariants.
- Transaction rollback and concurrency behavior.
- Idempotency and retry behavior.
- API response contracts.

Mocked repository tests do not prove database constraints, RLS policies or transaction behavior.

Validate database-sensitive changes against an isolated development or test database.

Run appropriate checks before completing a feature:

```bash
npm run typecheck
npm run lint
npm run build
npm test
```

Never claim unexecuted verification passed.

## 14. Operational Standards

- Validate environment configuration at startup.
- Keep secrets outside source control.
- Support graceful shutdown.
- Apply request size limits and intentional CORS policies.
- Use shared rate-limiting infrastructure when distributed enforcement is required.
- Maintain automated backups and tested recovery procedures.
- Optimize using measured workloads and query performance.
- Introduce caching, partitioning or additional services only when justified.

## 15. Implementation Governance

Before implementing a feature:

1. Read the relevant domain requirements.
2. Read the applicable database specification and dependencies.
3. Inspect existing implementation patterns.
4. Define the feature contract and acceptance criteria.
5. Identify security, data integrity and architectural impacts.
6. Obtain approval for protected changes.
7. Implement and verify the smallest coherent slice.

Follow `AGENTS.md`, `AI_RULES.md` and `WORKFLOW.md`.

Do not invent business requirements, change approved database relationships or replace foundational technologies without approval.

When requirements, architecture and implementation conflict, report and reconcile the conflict before proceeding.

Load only the documentation relevant to the active task.
