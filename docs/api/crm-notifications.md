# CRM In-App Notifications API

Base path: `/v1/institutes/:instituteId/notifications`. Every route requires an institute access token and an active institute membership. Notifications are scoped to the authenticated member and active institute. No notification permission key is required for self-access. Student notification APIs remain unchanged and are documented in [`student-portal.md`](student-portal.md).

## List notifications

`GET /v1/institutes/:instituteId/notifications`

Query parameters: `limit` (integer 1–100, default 30), `offset` (integer >=0, default 0), `read_status` (`all`, `read` or `unread`, default `all`), and optional `notification_type` (up to 80 characters). Expired notifications are excluded before pagination. Results sort newest first by `created_at`, then descending `id` for stable ties.

```json
{
  "data": {
    "notifications": [{
      "id": "uuid",
      "institute_id": "uuid",
      "member_id": "uuid",
      "notification_type": "member_invitation_issued",
      "title": "Institute invitation",
      "message": "You have been invited to join an institute.",
      "action_data": { "resource_type": "institute_member_invitation", "resource_id": "uuid", "action": "view" },
      "read_at": null,
      "created_at": "timestamp",
      "expires_at": null
    }],
    "pagination": { "limit": 30, "offset": 0, "total": 1, "has_more": false }
  }
}
```

## Unread count

`GET /v1/institutes/:instituteId/notifications/unread-count` accepts optional `notification_type` and returns `{ "data": { "unread_count": 1 } }`. It counts only the authenticated member's unexpired unread notifications.

## Read operations

- `PATCH /v1/institutes/:instituteId/notifications/:id/read` returns `{ "data": { "id": "uuid", "read_at": "timestamp" } }`. It preserves the first read timestamp and excludes expired notifications.
- `POST /v1/institutes/:instituteId/notifications/read` accepts `{ "notification_ids": ["uuid"] }`, with 1–100 IDs. Duplicate IDs collapse. It returns `{ "data": { "updated_count": 1, "notifications": [{ "id": "uuid", "read_at": "timestamp" }] } }`.
- `POST /v1/institutes/:instituteId/notifications/read-all` has no required body and returns `{ "data": { "updated_count": 1 } }`.

Bulk and read-all operations only modify own, unexpired, currently unread rows. Other members', students' and institutes' records are not returned or changed. Invalid input returns `400 VALIDATION_ERROR`; a single-read ID outside the caller's visible scope returns `404 NOT_FOUND`.

## Action data and internal creation

Action data is a structured resource reference (`resource_type`, `resource_id`, `action`) and never carries executable content or external redirect URLs. The destination must independently authorize access to the referenced resource. Internal backend code can create one or more `member_invitation_issued` notifications through the validated `createMemberNotifications` service. Its service-role RPC checks institute membership, deduplicates recipients and relies on the existing `(institute_id, member_id, event_key)` unique index. There is no public notification creation endpoint.

Canonical enquiry notifications (`enquiry_created`, `enquiry_assigned`) emit:

```json
{ "resource_type": "enquiry", "resource_id": "uuid", "action": "view" }
```

Historical stored rows created before COM-BE-28 with `resource_type: "student_enquiry"` remain readable by the list API.

The worker handles `auth.member_invitation_issued@1`, `enquiry.created@1`, and `enquiry.assigned@1`. Notification persistence and fenced outbox completion share one PostgreSQL transaction.
