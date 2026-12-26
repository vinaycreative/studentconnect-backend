# Feature: COM-BE-24 Student Portal Communication APIs

- **Status:** Implemented; student consent writes remain blocked by policy
- **Branch:** `feat/com-be-24-student-portal-communication-apis`

## Goal and scope

Reuse the Student Portal notification center, announcement publication snapshots, versioned student preferences and existing consent/eligibility services. No frontend changes, new tables, event producers, provider activation or new authentication model are included.

## Existing coverage matrix

| Capability | Status | Contract / implementation |
| --- | --- | --- |
| Notification list, category/read filters and pagination | Existing and preserved | `GET /v1/student/notifications`; filters expired and entitlement-disabled academic/fee types; deterministic timestamp/id sort. |
| Unread count, individual/bulk/read-all | Existing and preserved | Existing `/unread-count`, `PATCH /:notificationId/read`, `POST /read`, and `/read-all` routes. Scoped to authenticated student profiles and institute. |
| Notification action data | Existing and preserved | Existing `resource_type/resource_id/action` JSON passes through unchanged. The frontend resolves known routes and falls back to existing module list routes. Resource access remains independently authorized by each target API. |
| Announcement list/detail | Implemented | New Student Portal endpoints reuse publication-time recipient snapshots, active student checks, publication status and expiry rules. |
| Announcement attachments | Implemented | Student authorization and attachment reference are checked before validating current private storage object metadata and signing for 60 seconds. No storage key is returned. |
| Student preference read/update | Existing and preserved | `GET/PATCH /v1/student/institutes/:instituteId/communication-preferences`; versioned JSON field merge and optimistic concurrency. |
| Effective preference/channel availability | Implemented | New GET projection applies current shared eligibility; does not disclose providers, credentials, prices, or balances. External delivery stays unavailable while shared policy fails closed. |
| Student own contact consent status | Implemented read-only | New GET returns contact hash reference and state for the student’s own contact only; no guardian contact state is returned. |
| Student self-service consent grant/withdraw | Blocked | Current RPC requires an active institute member actor and verified private evidence for consent grants. No approved student actor/evidence policy or collection wording exists. No write endpoint was invented. |
| Guardian preferences/consent/history | Not exposed | Student routes do not return guardian consent state or delivery history. |
| Existing event integrations | Preserved | COM-BE-19 through COM-BE-22 producers are unchanged. Existing student notification event keys and action JSON are unchanged. |

## API and authorization

The new announcement routes mount under the existing `/v1/student/institutes/:instituteId` namespace and require `requireStudentAuth` plus `requireStudentInstituteContext`. Client-supplied student IDs are not accepted. `listVisibleAnnouncementsForStudent` and `canAccessAnnouncementAttachment` enforce active membership and publication snapshot semantics. Detail reads use the same tenant, snapshot, publication and expiry rules.

Preference endpoints continue to use the authenticated student profile and existing DB protection of `communication_v1`. The effective endpoint reduces internal eligibility results to a channel status and safe reason. Consent status recomputes only the student’s current contact references and omits guardian records and raw contact values. Consent write APIs remain absent until the member actor/evidence contract is approved for student self-service.

## Files

- `src/modules/communication/announcements/student-announcements.routes.ts`
- `src/modules/communication/announcements/student-announcements.service.ts`
- `src/modules/communication/announcements/announcements.service.ts` (student detail snapshot lookup)
- `src/modules/communication/settings/settings.routes.ts` (effective availability and own-contact consent status)
- `src/modules/auth/student/student-dashboard.routes.ts` (recent visible announcements)
- `src/app.ts`
- `tests/announcements.integration.test.ts`
- `docs/api/student-portal.md`, `docs/api/announcements.md`, and Milestone 06 architecture docs

## Verification

Verified locally:

- `npm run lint`, `npm run typecheck`, and `npm run build` pass.
- Unit suite: 62 files and 315 tests pass.
- Local PostgreSQL integration: `tests/announcements.integration.test.ts`, 3/3 pass.
- Migration `20261227190000_com_be_24_student_announcement_reads.sql` applies locally without a reset. Its RPC is executable by `service_role` and not by `authenticated`.
- `npx supabase db lint --local` completes; it reports existing warnings in unrelated functions, with no warning for the new RPC.
- `git diff --check` passes.

The integration test covers publication snapshot authorization, cross-institute denial, preferences, effective availability, consent privacy, and rejection of a forged/unavailable attachment backing object. No hosted database was changed.

## Remaining blockers and risks

- Student self-service grant/withdraw has no approved actor/evidence policy; external eligibility remains fail-closed.
- Existing notification payloads carry generic resource references. The current frontend safely falls back to existing list routes when a specific ID alias is absent. No frontend or historical notification payload migration is included.
- Announcement visibility intentionally follows the publication-time snapshot: later enrollment does not grant access; current inactive student status removes access. No batch-transfer audience policy was changed.
- No provider credentials, external messages or payment services are accessed by these APIs.
