# AI Rules

## Core rules (read each session)

- Confirm branch, dirty files, and the state snapshot before editing. Source code and executed checks establish actual behavior; approved decisions establish intended behavior. Investigate disagreements.
- Reuse current modules and shared utilities; don't generate empty files or layers for ceremony.
- Respect feature ownership: routes = HTTP registration; controllers = request/response; services = domain policy; repositories = persistence; schemas = boundary validation. See `ARCHITECTURE.md` for exceptions and examples.
- Never infer business policy, roles, tenancy, table design, or external integrations from the starter. Unknown material requirements become explicit questions or documented blockers.
- Never expose tokens, service keys or raw error stacks in responses. User identity must come from verified Supabase Auth, not caller-supplied IDs.
- Preserve existing public behavior unless an approved change explicitly alters it. Make small, reversible diffs.
- Tests must be actually executed to be called passed. Record failures and unrun checks honestly.
- Only update documentation that your work changes; do not rewrite workflow rules during normal feature work.

## Implementation consistency (read when coding)

- Before adding a route, middleware, controller, service, or error response, inspect the closest existing example and `ARCHITECTURE.md` §Implementation patterns. Prefer an existing shared convention over a new helper.
- Never create a DI framework, wrapper, custom error envelope, caching layer, or rate limiter merely because a pattern exists in a reference skill. Explain the concrete need first.
- Treat response shapes, middleware ordering, log redaction, and graceful shutdown as reviewable API/runtime behavior. Don't copy third-party examples without checking their assumptions.

## Protected changes (load before risky work)

Requires explicit approval **before execution**: deleting or rewriting real data, applying migrations to production, modifying auth / RLS policies or tenancy trust boundaries, breaking API contracts, replacing foundational technologies, deploying production, rotating secrets, and changing established architectural decisions. Drafting a safe proposal is allowed. For urgent fixes, state risk and a rollback plan.

## Impact analysis

For changes touching shared types, auth, DB schema, public APIs, or shared infrastructure: identify direct and indirect consumers, compatibility strategy, migration plan, and verification. Check `docs/DECISIONS.md` for relevant active decisions. Do not treat user approval of a feature as blanket approval for unrelated risky changes.

## Ambiguity and confidence

- Do not hallucinate existing routes, migrations, methods, tool results, or tests; inspect them.
- Prefer a bounded, stated assumption only for low-risk implementation details.
- When uncertainty changes authorization, data integrity, billing, deletion, contract behavior, or scope, stop and ask for the smallest necessary decision.
- Do not mark a task done when blockers, pending approvals, or required tests remain.
