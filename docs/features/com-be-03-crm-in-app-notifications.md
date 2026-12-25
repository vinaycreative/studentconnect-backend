# COM-BE-03 — CRM In-App Notifications

- **Status:** Implemented locally; full suite has one unrelated existing attendance failure
- **Branch:** `feat/com-be-03-crm-in-app-notifications`
- **Depends on:** COM-BE-01 outbox and COM-BE-02 worker

## Scope

Adds authenticated institute-member notification APIs over the existing `institute_notifications` table. Student Portal routes, triggers, event keys and read behavior are unchanged. The worker registers the approved version 1 `auth.member_invitation_issued` event handler. Invitation event production remains owned by the invitation domain; this task does not add a producer.

## Database and security

Migrations `20261225120000_com_be_03_member_notifications.sql` and `20261225120001_com_be_03_invitation_recipient_alignment.sql` add member-scoped created/unread indexes, additive authenticated member-self SELECT/UPDATE RLS policies and the final approved invitation recipient mapping. Existing student policies are unchanged. RLS binds the row to `private.current_institute_member_id(institute_id)` and the table's existing tenant/member foreign key prevents cross-institute recipients. The client still has only `read_at` update column privilege. Two `service_role`-only security-definer RPCs provide validated, idempotent bulk creation and a fenced invitation handler that inserts the notification and completes its outbox event in one transaction. No client can execute either RPC.

The internal creation service currently accepts the approved `member_invitation_issued` type, tenant/member IDs, a bounded title/message, stable event key, structured resource action data and optional expiry. SQL deduplicates member IDs, validates tenant membership and relies on the existing member-event unique index for repeated delivery. Resource pointers are not authorization grants.

## API

All endpoints require institute authentication and an active member in the route's institute context. No separate permission is needed to read or change the authenticated member's own notifications.

| Method | Route | Behavior |
|---|---|---|
| GET | `/v1/institutes/:instituteId/notifications` | `limit` (1–100, default 30), `offset`, `read_status=all\|read\|unread`, optional `notification_type`; excludes expired rows and orders by `created_at DESC, id DESC`. |
| GET | `/v1/institutes/:instituteId/notifications/unread-count` | Counts own unexpired unread notifications; optional `notification_type`. |
| PATCH | `/v1/institutes/:instituteId/notifications/:id/read` | Sets `read_at` once; repeat calls preserve the timestamp. |
| POST | `/v1/institutes/:instituteId/notifications/read` | Body `{ "notification_ids": ["<uuid>", ...] }`, 1–100 IDs; duplicates are collapsed and only own unexpired unread rows change. |
| POST | `/v1/institutes/:instituteId/notifications/read-all` | Marks all own unexpired unread notifications read. |

List response: `{ "data": { "notifications": [...], "pagination": { "limit", "offset", "total", "has_more" } } }`. Unread response: `{ "data": { "unread_count": 0 } }`. Individual read returns `{ "data": { "id", "read_at" } }`; bulk read returns `{ "data": { "updated_count", "notifications" } }`; read-all returns `{ "data": { "updated_count" } }`. Invalid filters/IDs use `400 VALIDATION_ERROR`; a notification outside the caller's visible scope returns `404 NOT_FOUND`.

## Worker and boundaries

The handler validates `auth.member_invitation_issued@1`, finds the tenant-matched invitation aggregate, creates one notification for the invited member using the stable invitation ID event key, and completes the outbox row only when worker ID, fencing token, processing status and lease are current. A repeated event is harmless due to recipient/event uniqueness. Missing invitation aggregates raise a safe retryable handler error. The worker remains disabled by default. No other event producer, delivery provider, frontend, preference, or student notification change is part of this slice.
