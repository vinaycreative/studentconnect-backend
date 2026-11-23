# Backend Architecture

**Status:** STANDARD FOUNDATION. Product-specific decisions belong in `PROJECT.md` and `DECISIONS.md`. The rules below are architectural defaults, not guesses about product behavior.

## Foundation

- Node.js LTS + strict TypeScript + Express 5; Supabase PostgreSQL and optional Supabase Auth; Zod at boundaries; Pino for structured logs; Vitest/Supertest for checks.
- Modular monolith first. Introduce Redis/queues, extra services, ORM, caching, or event buses only for demonstrated requirements, with an approved decision if cross-cutting.
- `app.ts` constructs the Express app without listening; `server.ts` starts and shuts down the server; `config/` validates env and builds infrastructure clients; `shared/` contains genuinely cross-cutting code; `modules/` contains business capabilities.

## Request lifecycle

`route -> auth (if needed) -> validate -> controller -> service (when domain logic exists) -> repository (when persistence exists) -> Supabase`. Shared error handler maps known errors to stable HTTP responses; unexpected errors log internally, return generic 500.

## Modules: exact file contract

Create `src/modules/<feature>/` only when a feature is approved. Choose **only files that add responsibility**:

| File                      | Owns                                                             | Must not own                            | Create when                                        |
| ------------------------- | ---------------------------------------------------------------- | --------------------------------------- | -------------------------------------------------- |
| `<feature>.routes.ts`     | Express Router, middleware order, endpoint mapping               | SQL or business rules                   | Feature exposes HTTP endpoints                     |
| `<feature>.controller.ts` | Parse typed HTTP data, invoke use case, translate result to HTTP | SQL, domain policy                      | HTTP logic would otherwise clutter route           |
| `<feature>.schema.ts`     | Zod input/output contracts, inferred DTO types                   | IO or business state                    | Untrusted input or formal response contract exists |
| `<feature>.service.ts`    | Domain rules, authorization decisions, orchestration             | Express Request/Response                | Nontrivial use case, reuse or multiple steps       |
| `<feature>.repository.ts` | Supabase queries, query filters, data mapping                    | Response status codes, policy decisions | Module persists data                               |
| `<feature>.types.ts`      | Domain types not safely inferred from schemas/generated DB types | Duplicate Zod types                     | Independent domain abstraction truly needed        |
| `<feature>.test.ts`       | Behavior and security scenarios                                  | Implementation-only snapshots           | Testable behavior is added                         |

A simple health endpoint does not need a service or repository. A feature with one nontrivial use case may start with one service; split as complexity emerges. Never generate empty placeholders. Keep feature-internal imports inside the module. Cross-module access goes through an intentional public interface/service, not another module's repository.

## HTTP API contracts

- Version product routes under `/v1`; health under `/health`. Avoid inconsistent envelopes: success `{ data: ... }`, error `{ error: { code, message } }`; do not leak internal error messages.
- Validate params, query, and body at the HTTP boundary. Zod parsing must precede using untrusted input. Distinguish malformed input (400), unauthenticated (401), forbidden (403), not found (404), conflicts (409), and unexpected errors (500).
- Default list endpoints to bounded pagination with deterministic ordering, documented limits, and validated filters. No unbounded `.select('*')` for large datasets. Avoid breaking existing contracts without approval.
- Validate, normalize and rate-limit public abuse-prone endpoints when exposed. Document idempotency behavior for actions that may be retried.

## Implementation patterns: follow existing code first

These conventions apply to new code. Before adding an abstraction, inspect the nearest existing implementation and preserve its established public contract. Examples below are **illustrative**, not mandatory file templates; never generate files merely to match an example.

### Route, controller, and service boundaries

- A route registers the URL, middleware in the correct order, and a handler; it does not make domain decisions.
- A controller translates **validated** HTTP input to a use-case call and translates the result into an HTTP response; it never queries a database directly.
- A service owns policy, business invariants, orchestration, and dependency handling. It must not depend on Express request or response objects.
- A repository or provider adapter isolates a real external dependency; create one only when the feature needs it. Never add unnecessary pass-through layers.
- Prefer explicit dependencies via factory parameters/constructors rather than global mutable objects or a DI container.

```ts
// Example of dependency injection and an HTTP-independent service
interface Clock {
  now(): Date
}
interface InviteSender {
  send(email: string): Promise<void>
}

export function createInvitationService(deps: { clock: Clock; sender: InviteSender }) {
  return {
    async request(email: string) {
      // Business policy belongs here; omit project-specific rules until defined.
      await deps.sender.send(email)
      return { requestedAt: deps.clock.now().toISOString() }
    },
  }
}
```

### Middleware: choose one path for each concern

- Global middleware in `app.ts`: request ID, structured HTTP logging, body size limits, CORS/security headers as required, route registration, not-found handler, and **last** the centralized error handler.
- Route-level middleware: authentication, authorization, request validation, and scoped rate limiting, in that order when applicable. Put authentication before checks requiring identity.
- Validate `params`, `query`, and `body` with Zod **before** passing values to business logic; use the parsed/normalized result rather than re-reading raw `req.body`.
- Express 5 propagates rejected async handler promises to error middleware. Avoid catch-and-return-success, duplicated try/catch wrappers, and custom async wrappers unless compatibility requires them.
- Rate limiting must use an intentional key and storage strategy; in-memory counters are not shared across horizontally scaled replicas. Never assert they provide distributed protection.

### One error and response contract

- Successful reads/writes return `{ data: ... }` with a suitable HTTP status. Use `201` for created resources; `204` for responses with no body. Pagination metadata can be added consistently when needed (e.g. `{ data: items, pagination: { limit, nextCursor } }`).
- Failed requests return `{ error: { code, message } }`; stable machine-readable `code` values are part of the API contract.
- `AppError` carries expected HTTP status and safe public message. Unexpected exceptions map to a generic `500` and are logged server-side with the request ID. Don't expose provider error bodies, stack traces, secrets, or raw validation diagnostics by accident.
- Validation failures use a stable `400` error code. Do not invent different response envelopes for different modules.

```ts
// Example controller: HTTP orchestration only; input is already validated
export function createInvitationController(service: {
  request(email: string): Promise<{ requestedAt: string }>
}) {
  return async (req: import("express").Request, res: import("express").Response) => {
    const { email } = req.body as { email: string } // parsed by prior Zod middleware
    const result = await service.request(email)
    res.status(202).json({ data: result })
  }
}
```

### Logging, readiness, and shutdown

- Log structured events with request ID, route/template, status, duration, and sanitized error context. Never log authorization headers, passwords, tokens, or entire bodies by default.
- Readiness (can serve traffic) and liveness (process is running) are different checks. An HTTP `/health` response alone must not be presented as proof that dependencies work.
- `server.ts` owns SIGTERM/SIGINT handling: stop accepting new requests, allow in-flight requests a bounded drain period, close owned connections/workers, then exit. Do not call `process.exit()` inside request handlers.
- Set intentional timeouts on outbound network operations. Retry only safe/idempotent actions with bounded attempts and backoff; avoid unbounded retries.

## Data and Supabase

- SQL migrations are the source of schema history: `supabase/migrations/<timestamp>_<name>.sql`. No manual undocumented production edits. Prefer additive migrations and forward fixes; production apply is a protected operation.
- For authenticated data requests, verify bearer token with Supabase Auth and use a per-request, user-scoped Supabase client so RLS applies. Never trust a request-supplied `user_id` or `tenant_id` as an authorization decision.
- RLS must be designed and tested for each exposed user-owned table. Use least privilege; enforce sensitive rules in policies and/or trusted server logic, not in the frontend. Don't use a privileged service key as a shortcut for ordinary user CRUD.
- Service-role/secret-key client (if ever added) must be isolated to explicit trusted operations and must enforce authorization itself because it may bypass RLS. It must never be accessible from browser code.
- Use SQL constraints for invariants, index proven access patterns, select needed columns, avoid N+1 queries. Multi-step atomic DB changes require one database transaction (e.g. RPC/SQL function), not a sequence of independent REST writes treated as atomic.
- Generate typed database definitions from the actual schema when product tables exist; don't invent them in the starter. External input remains validated even with static types.

## Security / identity

- Authenticate via `Authorization: Bearer <access_token>` where protected. The shared middleware verifies token using `auth.getUser(token)`; missing/invalid token returns 401.
- Authorization is separate from authentication. Every resource access must define object ownership / membership policy; a valid user token alone is insufficient.
- Bound request bodies; configure CORS for real clients when known; never log credentials, JWTs, secret keys or private payloads. Avoid detailed auth failures. Express must not expose stack traces.
- RLS, tenant isolation, role checks, and token refresh strategy depend on the project and must be explicitly designed during initialization.

## Errors, logging and reliability

- Throw `AppError` for anticipated problems; the central error handler formats/logs them. Do not swallow Supabase errors or expose raw provider responses to clients.
- `X-Request-ID` connects logs with responses; use structured request logs. Health endpoints are lightweight and do not prove external dependency readiness.
- Timeouts, retries with backoff, rate limits and graceful shutdown are designed for actual dependencies; retries only for safe/idempotent operations. Never retry non-idempotent payment/send blindly.

## Async / integrations (conditional)

- Do not deploy Redis/BullMQ by default. Introduce a durable queue when a request must outlive HTTP or survive process restarts. Define job payload schema, retry policy, idempotency key, concurrency, dead-letter/recovery and observability.
- Keep external vendors behind small adapters owned by their feature or `integrations/` only when genuinely shared. Verify webhook signatures using raw body as provider requires and dedupe events with a database constraint.

## Testing and enforcement

- Run `npm run typecheck`, `npm run lint`, and `npm test`. Test both success and negative paths, especially cross-user/tenant access.
- Unit tests isolate services; HTTP tests test status/response/validation; real RLS policies require integration tests against a test Supabase instance (mocked tests cannot prove isolation).
- CI runs basic static checks. Architecture constraints require review and eventually explicit import-boundary lint/tests; documentation alone is not a security control.

## Allowed evolution

Add files/abstractions when complexity makes their ownership clear. Record meaningful deviations in `DECISIONS.md`. Never force every project into organizations, queues, billing, or identical module counts.
