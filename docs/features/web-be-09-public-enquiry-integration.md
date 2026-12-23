# WEB-BE-09 — Public Enquiry Integration & Attribution

**Milestone:** 05 — Institute Landing Page & Public Website  
**Module:** Websites  
**Status:** Implemented locally on `feat/web-be-09-public-enquiry-integration`

## Architecture and persistence

Public website submissions use the existing `student_enquiries` and `student_enquiry_courses` entities, the public enquiry service and its established idempotency and short-window duplicate handling. No lead system, table or staff assignment workflow is added. The website-specific database wrapper locks the resolved `institute_websites` row, validates publication and current availability, maps public identifiers, and invokes the existing enquiry RPC. The same transaction persists the website ID, attribution, server-generated consent timestamps and privacy policy reference. A database constraint prevents a website-linked row from lacking required metadata.

The migration adds nullable `website_id`, `website_attribution`, `contact_consent_at`, `privacy_acknowledged_at` and `privacy_policy_reference` columns to `student_enquiries`, with an institute-aware FK and an index for website enquiries. Existing and CRM-created enquiries remain valid with all five fields null. No new table is introduced.

## Public contract

`POST /v1/public/websites/:slug/enquiries` accepts `student_name`, `phone`, optional `email`, `course_slug`, `branch_ref`, `message`, `attribution`, plus both explicit consent booleans. A body `idempotency_key` or the `Idempotency-Key` header may be used. The response is `{ "data": { "accepted": true, "message": "…", "replayed": false } }`; replay returns HTTP 200 and `replayed: true`, new accepted submissions return 201. Internal IDs and contact history are never returned.

Both public selections are optional. When supplied, course slugs and branch codes must exist in the current published public projection and remain eligible. The database also checks current course/branch compatibility and the branch set embedded in the published course snapshot. Public input cannot set tenant IDs, source, status, assignment, actor, or consent timestamps.

The website must be published, available under the current entitlement/safety rules, have the published lead form enabled, and contain nonempty privacy sections. Draft-only form/privacy changes do not affect public requests. The privacy reference is `sha256:` plus the lowercase SHA-256 digest of the published privacy configuration; the server creates both consent timestamps.

## Attribution and trust boundaries

Persisted attribution has only these keys: `hostname`, `landing_path`, `referrer`, `utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, and `utm_term`. The hostname must match the website's effective default hostname or an active, verified and routing-ready custom domain that is still entitled. It is caller-provided metadata, not an authority for resolving ownership. Landing paths must be relative and cannot contain query or fragment text. Referrers accept HTTP(S) URLs without credentials and have query and fragment removed. UTM values are trimmed, bounded text with control characters rejected. The JSON payload is limited to 4 KiB by the database wrapper.

New submissions store their attribution. A replay or duplicate does not replace historical attribution or consent; this prevents a retry from rewriting the first accepted touch data. Attribution is returned only from authenticated, tenant-authorized CRM enquiry list/detail APIs. Consent timestamps and policy reference are not exposed in CRM response models.

## CRM, assignment and notifications

The existing public enquiry RPC creates the `source = website` and `status = new` enquiry and uses existing assignment behavior (currently unassigned unless existing configured behavior applies). CRM users access it through existing authorized enquiry APIs and can use existing follow-up, status and admission conversion workflows. No notification provider or delivery path exists for this flow; CRM visibility is the completion signal and no message delivery is claimed.

## Legacy compatibility and security

`POST /v1/public/institutes/:instituteSlug/enquiries` retains its existing input and response contract and multi-course support. A database trigger applies current publication and form availability checks to public website-channel inserts for institutes with an initialized website and verifies public branch/course eligibility. Institutes without initialized websites retain their prior behavior. CRM-created enquiries (`created_by` set) and unrelated sources are not affected.

Both website and legacy routes retain existing honeypot, idempotency and duplicate behavior. Website intake has a 32 KiB body limit, the existing 30-per-IP rate limit, and an additional 15-per-website/IP limit. The route ignores proxy-supplied client IP headers and does not log request bodies. Responses are `no-store`. No public enquiry read, update or delete endpoint is added.

## Website contact configuration

`lead_generation` now includes `enabled`, `success_message`, `floating_whatsapp_enabled`, `mobile_call_enabled`, and `email_enabled`. The schema defaults missing fields for older saved configuration. Existing validated contact settings continue to carry WhatsApp number/message, public phone and email; section CTA actions remain code-enumerated. These fields drive future frontend display/links only. Contact clicks do not create CRM enquiries and no click analytics are implemented.

## Verification

The focused local Supabase integration test creates and publishes a website with course and branch profiles, submits and retries an enquiry, verifies invalid consent/reference/hostname handling, checks CRM attribution and database consent persistence, exercises follow-up, and verifies disabled form rejection through both website and legacy routes. Full regression, migration replay, database lint, typecheck, lint and build results are recorded in `docs/STATE.md` and the WEB-BE-09 final report.
