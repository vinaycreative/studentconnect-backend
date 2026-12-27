# COM-BE-28 — Enquiry Notifications & Staff Recipient Resolution

- **Status:** Implemented and verified locally
- **Branch:** `feat/com-be-28-enquiry-notifications` (from `features/notification-module`)
- **Decision:** `DEC-2026-063`
- **Migration:** [`supabase/migrations/20261227210000_com_be_28_enquiry_notifications.sql`](../../supabase/migrations/20261227210000_com_be_28_enquiry_notifications.sql)
- **API contract:** [`docs/api/crm-notifications.md`](../api/crm-notifications.md)

## Summary

Fixes the COM-BE-26 critical issue where public website enquiries (`assigned_member_id IS NULL`) generated no CRM notifications. Adds permission- and branch-aware staff recipient resolution (no hardcoded role names), introduces the minimal `enquiry.assigned` transactional outbox event/consumer, aligns enquiry `action_data.resource_type` to canonical `'enquiry'`, aligns manual communication targeting for `branch_id IS NULL` enquiries with RLS, and reuses COM-BE-27 effective in-app policy/preference resolution.

## Recipient resolution rules (`private.resolve_enquiry_member_authorized`)

- Eligible members must be active in the target institute with active `institute_auth` and non-deactivated institute.
- Authorization matches RLS (`private.can_access_student_enquiry`, `private.has_institute_permission`, `private.has_branch_access`):
  - Active `owner_member_id` is always authorized.
  - Otherwise member must hold an active role with `student.enquiries.read` or `student.enquiries.manage` (never hardcoded role names).
  - For branch-specific enquiries: requires `branch_access_type = 'all'` or an active link in `institute_member_branches` to that non-archived branch.
  - For `branch_id IS NULL` enquiries: any active member holding enquiry read/manage permission qualifies (matching existing RLS).
- **`enquiry.created`:**
  - Unassigned (including all public website enquiries) or inactive/unauthorized `assigned_member_id` → active owner + all authorized enquiry staff (deduplicated).
  - Authorized `assigned_member_id` → active assigned employee + active owner (deduplicated).
  - Does not auto-modify `assigned_member_id`.
- **`enquiry.assigned`:**
  - Emitted only on `UPDATE OF assigned_member_id` when `NEW.assigned_member_id IS NOT NULL` and `NEW.assigned_member_id IS DISTINCT FROM OLD.assigned_member_id` (never on initial `INSERT`, same-member reassignment, or removal).
  - Consumer notifies only the current active, authorized assignee matching the event's target member ID (suppresses stale out-of-order reassignments).
- Every candidate member is filtered through `private.is_in_app_recipient_eligible` (COM-BE-27). Owner personal preferences and explicit institute/category/event disables are never bypassed.

## Notification content & canonical action data

- Website enquiry: `New website enquiry` — `A new enquiry has been received from <student_name> through your institute website.`
- CRM enquiry: `New enquiry` — `A new enquiry has been created for <student_name>.`
- Assignment: `Enquiry assigned` — `An enquiry for <student_name> has been assigned to you.`
- Canonical `action_data`: `{ "resource_type": "enquiry", "resource_id": "<enquiry-uuid>", "action": "view" }`. Existing stored rows with legacy `resource_type: "student_enquiry"` remain readable through `GET /v1/institutes/:instituteId/notifications`.
- Baseline `in_app` system template for `enquiry.assigned` is seeded idempotently.

## Manual targeting alignment

- `src/modules/communication/requests/targeting.ts` now permits branch-scoped actors who hold enquiry permission to target `branch_id IS NULL` enquiries, matching `private.can_access_student_enquiry`. Tenant isolation, `communication.requests.read`/`send`, and external consent restrictions remain unchanged.

## Local end-to-end verification (Bright Academy)

- Verified against local active institute `Bright Academy` (`ae022b7e-092d-4258-8221-0ec764b77153`, published website slug `bright`, `communication_settings.events = {}`).
- Submitted `COM-BE-28 E2E Verification` via `service_submit_public_website_enquiry` → persisted `ENQ-8B4250AD` (`id: f552b52d-ff0a-493a-8c4b-f7fc4b109831`, `source: 'website'`, `assigned_member_id: null`, `branch_id: null`).
- Transactional outbox event `804b1b9d-9ce6-4a6c-b742-cbff980450f4` (`enquiry.created`, `{"source":"website"}`) created and processed via `CommunicationHandlerRegistry` + `registerStudentLifecycleHandlers` (`status: 'processed'`).
- Two notifications created automatically with canonical `action_data.resource_type = 'enquiry'`:
  - Active owner `9dccbab6-82ba-4ae6-9332-20ee36a3c159` (`herossix@gmail.com`); unread count increased `0 → 1`.
  - Active staff member `bd065f8f-72e5-4e05-bc16-248e7ff4b3f4` (`vnaycreative@gmail.com`, holds `student.enquiries.read` / `student.enquiries.manage`).
- Authenticated HTTP inbox API verification (`GET /notifications`, `/unread-count`) ran inside `tests/com-be-28-enquiry-notifications.integration.test.ts` (3/3 passed). Plaintext owner credentials for Bright Academy are not available in this session, so the Bright Academy HTTP inbox read step was verified via DB + automated HTTP integration test rather than logging in as `herossix@gmail.com`.

## Scope exclusions

- Automatic enquiry follow-up reminders (`COM-BE-31`), external enquiry consent integration, guardian/faculty expansion, fee/academic changes, real-time push, and CRM frontend changes.
