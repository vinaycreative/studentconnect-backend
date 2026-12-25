# COM-BE-01 — Communication Foundation & Transactional Outbox

- **Status:** Complete locally; ready for review
- **Branch:** `feat/com-be-01-communication-outbox`
- **Decision:** `DEC-2026-060`

## Goal & scope

Implement the shared outbox foundation and internal event publishing contract. This slice does not add domain event producers, worker execution, or the remaining Milestone 06 tables.

## Contracts

- **Data:** Migration `20261225100000_com_be_01_transactional_outbox.sql` creates `public.shared_outbox_events` with a nullable institute FK, event type/version, aggregate identity, JSON payload, globally unique idempotency key, status, attempts, availability, lease owner/expiry, fencing token, safe error metadata, and processing/creation timestamps. Constraints enforce platform versus institute ownership, valid names, the restricted payload allowlist, processing state consistency, and field bounds. Queue and lookup indexes support later processing.
- **Security:** RLS is enabled. `anon` and `authenticated` have no table privileges or publishing RPC execution. `service_role` has table access and can call `public.service_publish_outbox_event(...)`. The private enqueue helper is not directly executable by client or service roles; approved database functions can call it as their definer. Platform events use `platform.*` and null institute ownership; institute events require a valid institute FK.
- **Event contract:** `src/modules/communication/outbox/contracts.ts` validates the approved event catalogue, UUID aggregate identity, positive event version, tenant scope, stable idempotency key, optional availability time, and a strict payload with only `revision`, `reason_code`, and `source` fields. The small payload surface excludes credentials, contact data, and unrestricted object content.
- **Publishing:** `publishOutboxEvent` validates before the service-only RPC and validates its result. Re-publishing the same key and identical event returns the existing ID with `inserted: false`; reusing a key with changed event content raises an explicit idempotency conflict. `private.enqueue_shared_outbox_event(...)` can be called within a database business function so the mutation and event insertion commit or roll back together. The standalone Supabase RPC does not make a separate business operation atomic because separate requests do not share a transaction. No external communication occurs here.

## Acceptance criteria & verification

| ID | Observable result | Test / evidence | Status |
| --- | --- | --- | --- |
| AC-01 | Tenant and platform events satisfy scope rules; invalid scopes and payloads are rejected | Contract unit tests and local integration tests | Pass |
| AC-02 | Event insertion has safe defaults and duplicate/conflicting idempotency behavior | Local Supabase integration test | Pass |
| AC-03 | A failed transaction rolls back both a business probe row and its outbox event | `supabase/tests/com_be_01_outbox_transaction.sql` against local PostgreSQL | Pass |
| AC-04 | Client table reads and publishing RPC execution are restricted | Local SQL privilege checks and integration test | Pass |
| AC-05 | Existing behavior remains compatible | Full existing suite: 87 files / 287 tests | Pass |
| AC-06 | Repository checks pass | Typecheck, lint and build | Pass |

## Migration and database types

The forward migration was applied to the local Supabase database without reset. No remote migration was run. `src/types/supabase.ts` contains the outbox table and RPC types only; unrelated generated-schema differences in the local database were not included.

## Remaining dependencies

BE-02 must provide worker claiming, lease renewal/recovery, fencing-aware completion, retry behavior, and operational processing. Subsequent tasks can add database business producers in the same transaction as their originating operations. Existing notification triggers, notification event keys, Student Portal APIs, authentication emails and read/unread behavior were not modified or routed through the outbox.
