# Feature: COM-BE-23 Platform Communication Administration

- **Status:** In progress
- **Branch:** `feat/com-be-23-platform-communication-admin`

## Goal and scope

Add centralized platform communication inspection, reuse existing management APIs, and provide an atomic, idempotent platform credit adjustment. The implementation does not activate real dispatch or payment processing.

## Coverage matrix

| Capability | Status | Implementation / remaining work |
| --- | --- | --- |
| Existing managed provider, sender, standard template and price administration | Implemented earlier; read access extended | Existing APIs reused; mutation permissions unchanged. |
| Platform overview, request history and usage period inspection | Implemented | Bounded date and page inputs; logical deliveries rather than attempts. |
| Institute provider metadata inspection | Implemented | Scoped to institute-owned rows; safe projection excludes credentials. |
| Delivery, attempt and provider-event inspection | Implemented | Masked destinations; no raw provider payloads. |
| Credit balance and immutable ledger inspection | Implemented | Existing authoritative accounting service reused. |
| Credit adjustment | Implemented | Service-only database function, actor attribution, exact amount, financial lock, idempotency and balance guard. |
| Credit purchase inspection | Implemented | Safe purchase and event evidence projection. |
| Operational alert inspection | Implemented | Read-only inspection of selected outbox events. |
| Plan entitlement administration | Existing platform plan/feature APIs | No duplicate plan API or allowance reset introduced. |
| Payment reconciliation mutations | Not implemented | Existing reconciliation operation is institute-context-bound; no platform actor audit contract was approved. |
| Delivery retry and reconciliation mutations | Not implemented | Existing retry/reconcile path is institute-context-bound. Platform actor, eligibility and audit integration is required. |
| Institute settings, sender/template readiness and consolidated summary | Partial | Provider and existing usage/accounting endpoints are inspectable; no new synthesized summary endpoint. |
| Platform-funded communication | Not implemented | No platform-owned request and audience/consent contract exists. Existing requests are institute-owned. |
| Platform administrator notification persistence | Not implemented | COM-BE-22 identified the missing approved destination and persistence architecture; no table was added. |
| Administrative audit-history API | Not implemented | Adjustment ledger entries retain actor and evidence, but no general platform audit-history resource is established. |
| Provider quota reporting / alert resolution | Not implemented | No authoritative quota source or alert resolution state exists. |

## Data and authorization

Migration `20261227160000_com_be_23_platform_communication_admin.sql` adds `communication.platform.read` and `communication.credits.adjust`, the service-only overview and adjustment functions. Migration `20261227170000_com_be_23_communication_admin_safeguards.sql` adds bounded-query indexes, Finance adjustment access, metric semantics and adjustment direction checks. Migration `20261227180000_com_be_23_adjustment_replay_direction.sql` also binds idempotent replay to the original adjustment direction. All three are applied to local Supabase without resetting it.

Read routes require `communication.platform.read`. Existing management permissions continue to authorize writes. Credit adjustments require `communication.credits.adjust`; the database function additionally requires service role and an active platform actor. It locks the institute and test ledger scope, checks idempotent replay/conflict, protects reservations through the existing balance model and appends rather than mutates ledger history.

## Verification

- `npm run typecheck`, `npm run build`, and targeted ESLint for all changed TypeScript files passed.
- Full unit suite passed: 61 files and 313 tests. The focused COM-BE-23 and outbox tests account for 13 passing tests, including unauthenticated route rejection.
- Local DB catalog checks confirm both RPCs deny `authenticated` and allow `service_role`; both new permission keys exist. The rollback probe verified direction-conflicting idempotency reuse is rejected and rolled back. Earlier rollback probes covered replay and insufficient balance.
- `npx supabase db lint --local` completed with warnings in existing unrelated functions; no COM-BE-23 function warning was reported.
- `npx supabase migration up --local` applied migration `20261227180000` without reset. Earlier migrations `20261227160000` and `20261227170000` were already present locally.
- No real provider sends, payment transactions, or database reset were performed.

## Handoff / remaining work

COM-BE-23 remains incomplete because platform payment/delivery mutation operations, platform-owned communication and notification persistence do not have approved platform actor, ownership, audience and audit contracts. No commit, push or merge has been made.
