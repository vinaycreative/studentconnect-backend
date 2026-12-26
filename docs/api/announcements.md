# Announcements & Audience Targeting API

Base path: `/v1/institutes/:instituteId`. All endpoints require institute authentication, active membership and active subscription context.

Permissions:
- `communication.announcements.read` — list, inspect, and preview audiences
- `communication.announcements.manage` — create, edit, delete drafts, schedule, cancel schedule, correct, and archive
- `communication.announcements.publish` — publish and withdraw

Branch authorization is enforced through `resolveBranchAccess` against every target. Institute-wide targets (`all_students`, `all_staff`, `all_members`) require owner or `branch_access_type = 'all'` access.

## Audience preview

### `POST /v1/institutes/:instituteId/communication/audience-preview`

Informational, stateless preview using the same union-semantics resolution and deduplication rules as publication. Does not persist announcements/snapshots, create notifications, send messages, or reserve credits. Cost estimation is not included in COM-BE-05.

Request body:
```json
{
  "targets": [
    { "audience_type": "all_students" },
    { "audience_type": "branch_students", "branch_id": "uuid" },
    { "audience_type": "branch_staff", "branch_id": "uuid" },
    { "audience_type": "course", "course_id": "uuid" },
    { "audience_type": "batch", "batch_id": "uuid" },
    { "audience_type": "student", "student_id": "uuid" },
    { "audience_type": "member", "member_id": "uuid" }
  ],
  "recipient_categories": ["student", "member"],
  "channels": ["in_app"]
}
```

Response (`200`):
```json
{
  "data": {
    "semantics": "union",
    "recipient_count": 5,
    "student_count": 3,
    "member_count": 2,
    "guardian_count": 0,
    "eligible_count": 4,
    "eligible_in_app_count": 4,
    "suppressed_count": 1,
    "invalid_count": 0,
    "channel_summary": {
      "in_app": { "eligible": 4, "deferred": 0, "suppressed": 1, "invalid": 0 }
    },
    "exclusion_reasons": { "PREFERENCE_DISABLED": 1 },
    "informational_only": true
  }
}
```

No raw student, staff, or guardian contact values are returned.

## Announcements

### `GET /v1/institutes/:instituteId/announcements`

Query parameters: `limit` (1–100, default 20), `offset` (default 0), `status` (`draft|scheduled|published|withdrawn|archived`), `include_archived` (`true|false`; default excludes `archived`), `priority` (`normal|important`), `from`, `to` (ISO datetime with offset).

Returns `{ "data": { "announcements": [...], "pagination": { "limit", "offset", "total", "has_more" } } }`. Each row includes `target_summary: { count, audience_types }`.

### `POST /v1/institutes/:instituteId/announcements`

Creates a draft announcement (`201`). Body:
- `title` (1–200 chars, trimmed)
- `content` (1–10000 chars, trimmed)
- `priority` (`normal` | `important`, default `normal`)
- `channels` (1–4 unique values from `in_app`, `email`, `sms`, `whatsapp`, default `["in_app"]`)
- `recipient_categories` (1–3 unique values from `student`, `member`, `guardian`, default `["student", "member"]`)
- `attachments` (0–10 unique `{ "file_id": "uuid" }` referencing same-institute `available`, non-deleted, member-uploaded `shared_files` rows with approved MIME types and size ≤ 10 MiB; storage keys are never returned)
- `targets` (0–100 validated audience targets)
- `expires_at` (optional future ISO datetime with offset)

Drafts are invisible to recipients and generate no notifications.

### `GET /v1/institutes/:instituteId/announcements/:id`

Returns the announcement, its `targets`, and `publication_request` summary (counts only, no contact PII) once published.

### `PATCH /v1/institutes/:instituteId/announcements/:id`

Updates a `draft` or `scheduled` announcement with optimistic concurrency (`expected_revision`). Returns `409 VERSION_CONFLICT` on stale revision and `409 PUBLISHED_ANNOUNCEMENT_IMMUTABLE` for published, withdrawn, or archived announcements.

### `DELETE /v1/institutes/:instituteId/announcements/:id`

Deletes a `draft` announcement only. Non-draft deletions return `409 ANNOUNCEMENT_DELETE_FORBIDDEN`.

### `POST /v1/institutes/:instituteId/announcements/:id/schedule`

Schedules or reschedules a `draft` or `scheduled` announcement (`{ scheduled_at, expected_revision? }`). Requires at least one valid target and a future `scheduled_at` before `expires_at`. Does **not** resolve the audience at scheduling time; returns `execution_status: "pending_scheduler_com_be_10"` because automatic scheduled execution is deferred to **COM-BE-10**.

### `POST /v1/institutes/:instituteId/announcements/:id/cancel-schedule`

Cancels a `scheduled` announcement back to `draft` (`{ expected_revision? }`).

### `POST /v1/institutes/:instituteId/announcements/:id/publish`

Immediately publishes a `draft` or `scheduled` announcement (`{ idempotency_key? }`). Revalidates attachments and target authorization, resolves and deduplicates recipients using union semantics, atomically persists `communication_requests` + `communication_request_recipients` + `status = 'published'` + `announcement.published@1` outbox event.

Repeat calls are idempotent and return `already_published: true` without creating duplicate snapshots or notifications. External channels (`email`, `sms`, `whatsapp`) are never reported as sent; when selected, `external_delivery_status` returns `"not_enabled"`.

### `POST /v1/institutes/:instituteId/announcements/:id/withdraw`

Withdraws a `published` announcement (`{ reason? }`). Records `withdrawn_at`, `withdrawn_by`, and `withdrawal_reason`, removes it from active recipient visibility and attachment access, and prevents unprocessed worker notification generation while preserving historical notifications and read state.

### `POST /v1/institutes/:instituteId/announcements/:id/correct`

Creates a new linked `draft` announcement referencing `corrected_from_announcement_id` (optional field overrides). Leaves the original published/withdrawn announcement immutable and does not automatically withdraw it.

### `POST /v1/institutes/:instituteId/announcements/:id/archive`

Archives a `draft`, `scheduled`, `published`, or `withdrawn` announcement. Archived records are excluded from default listing views while preserving historical snapshots and notifications.

## Student Portal visibility and attachment access

Student-facing routes are implemented in COM-BE-24:
- `GET /v1/student/institutes/:instituteId/announcements` — paginated visible announcement list.
- `GET /v1/student/institutes/:instituteId/announcements/:announcementId` — authorized details.
- `GET /v1/student/institutes/:instituteId/announcements/:announcementId/attachments/:fileId` — authorized 60-second signed download URL.

Visibility requires current active student membership, `status = 'published'`, unexpired `expires_at`, and presence in the publication-time `communication_request_recipients` snapshot. Optional notification preferences suppress notification creation, not announcement visibility. Student projections exclude internal authoring/audience fields and storage keys. Attachment access rechecks the same snapshot and current private storage object before signing.

COM-BE-05 reusable helpers remain in `src/modules/communication/announcements/announcements.service.ts`: `listVisibleAnnouncementsForStudent`, `listVisibleAnnouncementsForMember`, and `canAccessAnnouncementAttachment`.
