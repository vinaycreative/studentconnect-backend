# WEB-BE-06 — Draft Preview, Publication & Availability

**Status:** Complete. Commit `f06a693` was pushed on `feat/web-be-06-website-publication` and fast-forwarded into `feat/websites`.

## Architecture

WEB-BE-06 keeps the website lifecycle in the existing website module. `website-composition.service.ts` builds one explicit, sanitized rendering projection from the draft configuration and eligible website content profiles. Preview and publish share this composer. The output is validated against the versioned `websiteSnapshotSchema`; it contains rendering configuration, identity, effective navigation, eligible content, and asset references, with no operational fee fields, private file keys, or consent evidence.

Preview reads through the authenticated tenant client and resolves operational course, professor, and branch status before including profiles. Achievement data is projected through a service-only safe snapshot function. Testimonial and faculty eligibility is checked against current consent state. Asset references are checked using WEB-BE-04's existing eligibility service. Durable emergency suppressions are read separately and applied during composition.

## Lifecycle and concurrency

`GET /website/preview` is authenticated, permission-gated, private, non-cacheable and noindex. It returns the normalized draft rendering payload plus readiness errors, warnings, suppression notices, effective availability, draft revision, and short-lived signed URLs for eligible media.

`POST /website/publish` accepts `expected_revision`. The composer first rejects blocking validation issues and excludes currently ineligible optional content. PostgreSQL `publish_website` then locks the website row, verifies the expected revision, active institute, member, current entitlement, snapshot identity/revision and selected content eligibility, and updates the published snapshot and lifecycle metadata atomically. First successful publication sets `first_published_at` and locks the slug. Republish replaces the snapshot but preserves the first timestamp.

WEB-BE-03 course, faculty and branch profile writes increment `draft_revision` in database triggers, including writes outside the HTTP profile routes. This makes relational edits participate in optimistic publication concurrency. The publication RPC's website-row lock serializes lifecycle operations; the RPC fails if revision, eligibility, entitlement, identity or snapshot checks no longer match. The existing profile removal RPC avoids double-incrementing its revision.

Direct status, published snapshot, publication revision and lifecycle timestamp changes are rejected unless executed inside the lifecycle RPC. `POST /website/unpublish` needs `website.unpublish` but no active subscription or website entitlement. It preserves both drafts and the stored snapshot. Repeated unpublish is idempotent; republication is explicit.

## Availability and safety

Website availability requires published status, an active institute, current subscription business operations, enabled `website.enabled`, and a supported snapshot version. A renewal can restore availability for a previously published website without publishing draft changes. It does not reverse manual unpublication.

Current eligibility functions fail closed for content. Inactive courses/professors/branches, hidden or removed profiles, withdrawn faculty/testimonial consent, ineligible achievements, revoked assets, institute suspension, entitlement loss and durable emergency suppression prevent future delivery. Safety checks are reusable by future public delivery; they do not mutate an old published snapshot. Consent withdrawal remains distinct from emergency suppression.

WEB-BE-06 adds `website_content_revocations` only for emergency targets without a suitable existing lifecycle (course/faculty/branch profiles, achievements and testimonials). Revocations are tenant-scoped, durable, permanent and audited. Asset revocation delegates to the existing WEB-BE-04 asset operation. A normal edit cannot clear suppression; restoring visibility requires a new eligible domain record through its existing workflow.

## Database changes

- `20261223120012_web_be_06_publication_safety.sql` adds four website permissions, role grants, durable emergency suppressions, relational profile revision triggers, guarded lifecycle writes, and publication/unpublication/revocation/current-availability RPCs.
- `20261223120013_web_be_06_snapshot_eligibility.sql` extends asset eligibility to the approved usage types and adds safe achievement snapshot/current published-content eligibility functions.
- `20261223120014_web_be_06_publication_lint_cleanup.sql` replaces the publication RPC body with the same checks and writes after removing two unused local variables.
- Existing tables and the `published_config` snapshot column are reused. No publication history, domains, or duplicate website tables are added.

All three migrations were applied to the existing disposable local Supabase database without reset. No remote database write was performed.

## API and permissions

Full endpoint contracts, examples, error responses, snapshot shape, and future public caching requirements are documented in [`docs/api/websites.md`](../api/websites.md#web-be-06-preview-and-lifecycle).

| Operation | Additional permission | Subscription / entitlement |
| --- | --- | --- |
| Preview | `website.preview`, `website.content.read` | Required |
| Publish / republish | `website.publish`, `website.content.read` | Required |
| Unpublish | `website.unpublish` | Not required |
| Emergency revoke | `website.content.revoke` | Not required |

All operations also require `website.read`, authentication and current institute context. No new public route, public asset delivery, domain resolver, public preview share, or publication history was introduced. Existing public enquiry behavior remains unchanged.

## Verification

The WEB-BE-06 local Supabase integration test covers private preview headers/state, atomic first publication, slug locking, draft/published separation, stale revisions, profile-driven revision invalidation, operational fee omission, emergency suppression, republish, manual unpublication, idempotent unpublish, and direct lifecycle-write rejection. Additional broader regression and repository checks are recorded after completion below.

### Final verification record

Full backend suite: 78 files / 254 tests passed. WEB-BE-05/06 integration tests pass after updating the WEB-BE-05 fixture to use the protected publication API. Lint, typecheck, build and local migration application pass. Database lint reports existing warnings in unrelated functions; WEB-BE-06 publication warnings were removed. Migration inventory shows `20261223120012`–`20261223120014` applied locally. No reset or remote database operation was performed.
