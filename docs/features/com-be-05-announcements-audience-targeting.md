# COM-BE-05 — Announcements & Audience Targeting

- **Status:** Implemented locally
- **Branch:** `feat/com-be-05-announcements-audience-targeting` (from `features/notification-module`)
- **Depends on:** COM-BE-01 outbox, COM-BE-02 worker, COM-BE-03 CRM in-app notifications, COM-BE-04 settings/preferences/consent
- **API contract:** [`docs/api/announcements.md`](../api/announcements.md)

## Scope

Implements institute announcement management, reusable union-semantics audience resolution, stateless audience preview, publication-time recipient snapshots using minimal shared `communication_requests` and `communication_request_recipients`, attachment validation over `shared_files`, scheduling configuration (execution deferred to COM-BE-10), withdrawal, linked correction drafts, archiving, expiration, and atomic in-app notification integration via `announcement.published@1`.

External email/SMS/WhatsApp delivery, cost estimation, provider configuration, credit accounting, automatic scheduled publication execution, and Student Portal announcement HTTP endpoints (COM-BE-24) remain out of scope.

## Database and security

Migration [`20261226120000_com_be_05_announcements_audience_targeting.sql`](../../supabase/migrations/20261226120000_com_be_05_announcements_audience_targeting.sql) is applied to local Supabase without reset and synchronized in `src/types/supabase.ts`:

- Adds permissions `communication.announcements.read`, `communication.announcements.manage`, and `communication.announcements.publish`, assigned to existing `administrator` roles.
- Adds `public.institute_announcements` with tenant-safe composite FKs, lifecycle CHECK constraints, optimistic concurrency `revision`, `publication_revision`, `corrected_from_announcement_id`, withdrawal/archive metadata, and `private.protect_published_announcement()` trigger enforcing published immutability, forward-only status transitions, and draft-only deletion.
- Adds `public.institute_announcement_targets` with exact per-type reference CHECKs, `UNIQUE NULLS NOT DISTINCT` deduplication, and `private.protect_published_announcement_targets()` lock trigger once parent announcement is published/withdrawn/archived.
- Adds minimal shared `public.communication_requests` (one publication request per announcement via partial unique index `(institute_id, announcement_id)`) and `public.communication_request_recipients` (immutable student/member/guardian snapshot with partial unique indexes including guardian destination deduplication).
- Extends `public.institute_notifications` with nullable tenant-safe `announcement_id` FK and partial index `idx_notification_announcement`; existing notification records, event keys, and triggers remain unchanged.
- RLS enabled on all new tables. Client writes are revoked; authenticated members with `communication.announcements.read` receive `SELECT` on announcements, targets, and request summaries. `communication_request_recipients` is restricted to `service_role`.
- Adds `service_role`-only RPCs:
  - `public.service_publish_announcement(...)` — locks the announcement `FOR UPDATE`, returns idempotently if already published, persists `communication_requests` + `communication_request_recipients`, transitions status to `published`, and calls `private.enqueue_shared_outbox_event` for `announcement.published@1` in the same transaction.
  - `public.service_handle_announcement_published_notification(...)` — verifies lease/fencing token, revalidates announcement status (`published`), expiry, and current active student/member status with `auth_id IS NOT NULL`, inserts deduplicated `institute_notifications` (`event_key = 'announcement_published:<id>:<rev>'`, `action_data = { resource_type: 'announcement', resource_id, action: 'view' }`), updates `communication_requests.status = 'completed'`, and marks the outbox event `processed` atomically.

## Implementation modules

- `src/modules/communication/outbox/contracts.ts` — adds `'announcement.published'` to `OUTBOX_EVENT_TYPES` (maps to existing `'announcement'` category in COM-BE-04 `policy.ts`).
- `src/modules/communication/announcements/contracts.ts` — strict Zod schemas for all 9 audience types, canonical target deduplication, attachments, create/update/list/schedule/cancel/publish/withdraw/correct/archive/preview.
- `src/modules/communication/announcements/audience.service.ts` — reusable union-semantics `resolveAudience` and `validateTargetsAuthorization` (designed for reuse by COM-BE-09). Enforces institute/branch scope, deduplicates multi-enrollment students and shared guardian destinations, evaluates COM-BE-04 preferences/settings/consent without N+1 queries, and returns summary counts without raw contact PII.
- `src/modules/communication/announcements/announcements.service.ts` — announcement lifecycle operations, `shared_files` attachment validation (never returning storage keys), reusable `publishAnnouncement` (for HTTP + future COM-BE-10 scheduler), and internal visibility/attachment helpers (`listVisibleAnnouncementsForStudent`, `listVisibleAnnouncementsForMember`, `canAccessAnnouncementAttachment`).
- `src/modules/communication/announcements/announcement-published.handler.ts` — registers `announcement.published@1` on `CommunicationHandlerRegistry`, wired into `src/modules/communication/worker/main.ts`.
- `src/modules/communication/announcements/announcements.routes.ts` — mounted in `src/modules/institutes/institutes.routes.ts` using existing `resolveBranchAccess`.

## Verification

- `npm run typecheck` — passed
- `npm run lint` — passed
- `npm run build` — passed
- `tests/announcements.unit.test.ts` — **4/4 passed**
- Full suite (`npx vitest run`): **94/95 files passed (336/342 tests)**; the single failure was `tests/communication-worker.integration.test.ts` picking up 2 leftover `announcement.published` rows from an earlier uncleaned test run.
- After adding `afterAll` outbox cleanup in `tests/announcements.integration.test.ts` and removing the leftover test rows, `npx vitest run tests/communication-worker.integration.test.ts tests/announcements.integration.test.ts` passed **2/2 files (9/9 tests)**.
- Local migration `20261226120000` applied without database reset. No remote database operations were performed.

## Remaining dependencies

- Automatic scheduled announcement execution belongs to **COM-BE-10**.
- External email/SMS/WhatsApp delivery, provider accounts, templates, and cost estimation belong to **COM-BE-06**–**COM-BE-09** and later tasks.
- Student Portal announcement HTTP routes belong to **COM-BE-24** (reusing `listVisibleAnnouncementsForStudent` and `canAccessAnnouncementAttachment`).
