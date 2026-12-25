# WEB-BE-01 — Website Foundation API

## WEB-BE-13 secure draft preview

- `POST /v1/institutes/:instituteId/website/preview-sessions` requires an institute access token, `website.read`, `website.preview`, `website.content.read`, active subscription and `website.enabled`. Body: `{ "expected_revision": 12 }`. A stale saved draft returns `409 WEBSITE_DRAFT_REVISION_CONFLICT`. Success returns the revocable `session_id`, a cryptographically random one-use `ticket`, `expires_in_seconds: 120`, and the server-configured `preview_origin`. Ticket values are never stored or logged; only their SHA-256 hashes are stored.
- `POST /v1/public/website-previews/exchange` accepts `{ "ticket": "..." }` and returns a 256-bit `preview_credential` plus `expires_in_seconds: 600`. Tickets are consumed atomically; expired and replayed tickets return the same generic `401 WEBSITE_PREVIEW_TICKET_INVALID` response. Exchange rechecks the originating CRM login session, current member, permission, institute and website eligibility.
- `GET /v1/public/website-previews/current` requires `Authorization: Bearer <preview_credential>`. It returns the latest saved draft snapshot, the actual `draft_revision`, validation messages, and `asset_url_template`. Unsaved CRM editor values are never included. The endpoint does not return signed storage URLs.
- `GET /v1/public/website-previews/assets/:assetId` uses the same bearer credential and streams only an asset currently referenced by the authorized composed snapshot. It rechecks the website asset row, private shared-file metadata and storage object on each request. Unreferenced, revoked, cross-tenant or incompatible/private academic files return `404 WEBSITE_PREVIEW_ASSET_NOT_FOUND`.
- `DELETE /v1/institutes/:instituteId/website/preview-sessions/:sessionId` revokes the calling member's session. Subsequent snapshot and asset requests fail. Original CRM session revocation, membership/permission loss, institute status change, subscription loss, website entitlement loss, preview expiry and explicit revocation are checked on every protected request.

Preview responses are private/no-store and noindex. Preview credentials are accepted only on these preview routes and never as CRM authentication. `WEBSITE_PREVIEW_ORIGIN` is a server setting containing an origin only; production requires HTTPS. No origin or redirect target is accepted from a request.

The website frontend owns its HttpOnly cookie and should set `Secure` in production, `SameSite=None; Partitioned` for cross-site iframe preview where supported, host-only scope (`Domain` omitted), `Path=/preview`, and a 600-second max age. The exchange must occur server-to-server so the credential is not exposed to browser JavaScript. Browsers without partitioned-cookie support need a top-level first-party preview fallback; backend authorization does not depend on iframe cookie support.

This contract is additive. Existing authenticated CRM `GET /website/preview` still returns its existing `asset_previews` contract; public published website APIs are unchanged.

All endpoints require an authenticated institute member and use the institute context in the route. Website identity is independent of `institutes.slug`.

## Overview

`GET /v1/institutes/:instituteId/website` requires `website.read`. Returns `configured`, `website`, entitlement status, effective availability/reason and permitted actions. Before initialization, `website` is null. Configuration is not returned. This read remains available after subscription expiry when institute membership and permission remain valid.

## Initialize

`POST /v1/institutes/:instituteId/website/initialize` requires `website.manage`, an eligible active subscription and `website.enabled` entitlement. Optional JSON body: `{ "slug": "northside-academy" }`. Omitting slug derives one from the institute name and adds a numeric suffix on collision. Initialization is draft only and repeat calls return the existing website without replacing its configuration.

## Check slug

`GET /v1/institutes/:instituteId/website/slug-availability?slug=northside-academy` requires `website.read`. Returns `{ data: { valid, available } }`. Invalid/reserved values return false values; unavailable slugs reveal no owner identity.

## Change slug

`PATCH /v1/institutes/:instituteId/website/slug` requires `website.manage`, an eligible active subscription and `website.enabled`. Body: `{ "slug": "northside-academy" }`. A published website cannot change slug, including after unpublishing.

Common errors include `VALIDATION_ERROR` (400), `WEBSITE_NOT_CONFIGURED` (404), `WEBSITE_SLUG_TAKEN` (409), `WEBSITE_SLUG_LOCKED` (409), `SUBSCRIPTION_REQUIRED` (403) and `ENTITLEMENT_DISABLED` (403).

## WEB-BE-07 domains and hostname resolution

Default hostname is derived as `{website.slug}.{WEBSITE_BASE_DOMAIN}`; the production base is `studentconnect.com`, for example `northside-academy.studentconnect.com`. Default hostnames have no domain rows and are routed by the shared Vercel project's `*.studentconnect.com` wildcard. Reserved first-level slugs include `www`, `api`, `crm`, `student`, `admin`, `app`, `auth`, `mail`, `support`, `web`, `status`, `staging`, `dev`, `assets`, `cdn`, and `preview`. `WEBSITE_RESERVED_DOMAINS` adds actual StudentConnect-owned namespaces; hostnames equal to or below any configured namespace are reserved.

- `GET /v1/institutes/:instituteId/website/domains` requires `website.read` and returns the derived default, configured and effective primary hostnames, custom domain records, entitlement state and website availability.
- `POST /v1/institutes/:instituteId/website/domains` requires `website.manage`, active institute, `website.enabled`, `website.custom_domain`, and configured Vercel credentials. Body: `{ "hostname": "www.example.org" }`. It creates a local pending claim and returns the connection-specific StudentConnect TXT challenge. Provider registration waits until this DNS proof succeeds.
- `GET /v1/institutes/:instituteId/website/domains/:domainId` requires `website.read` and is scoped to the current website. It returns persisted last-known connection status and safe DNS instructions; it does not call Vercel.
- `POST /v1/institutes/:instituteId/website/domains/:domainId/verify` requires `website.manage`, active institute and the custom-domain entitlement. It checks the exact StudentConnect TXT token, registers/reconciles the hostname on the configured Vercel project, completes available Vercel TXT verification, checks provider DNS configuration and performs a bounded direct HTTPS readiness probe. Pending conditions are returned as status, not reported as success.
- `PUT /v1/institutes/:instituteId/website/domains/primary` requires `website.manage`; body `{ "domain_id": "uuid" }` selects an eligible active custom domain, and `{ "domain_id": null }` restores the default preference.
- `DELETE /v1/institutes/:instituteId/website/domains/:domainId` requires `website.manage`, disables local serving immediately, and removes the project-domain hostname from Vercel. Failed cleanup remains reserved and retryable; it does not free the hostname for a different institute.
- `GET /v1/public/websites/resolve?hostname=northside-academy.studentconnect.com` resolves an exact default or custom hostname and returns `{ "data": { "slug": "northside-academy", "requested_hostname": "...", "primary_hostname": "...", "redirect_required": false } }`. It uses the query value, never `Host` or forwarded host headers. Unavailable and unknown hosts receive the same generic 404.

At most one standalone custom hostname or its exact registrable root plus `www` pair may be connected. Each hostname is verified independently. The StudentConnect proof record is an absolute TXT owner name `_studentconnect-verification.<hostname>` with the returned random value. Vercel registration happens only after this proof. Vercel project verification is separate; DNS configuration and TLS readiness are also required before `active`. The Vercel project ID and team ID are server configured and never accepted from a client.

Management responses expose provider verification challenges and the provider-recommended highest-ranked A/CNAME values, plus the StudentConnect challenge. Record names are marked either absolute or relative to the DNS zone. Institutes must preserve unrelated MX/TXT and service records. A failed cleanup remains in `provider_cleanup_pending` and blocks hostname reassignment until provider removal is reconciled. Vercel credentials are optional server environment variables; unrelated website APIs and default hostname resolution work without them, while custom-domain operations return `WEBSITE_DOMAIN_INTEGRATION_UNAVAILABLE`.

The provider client uses the fixed `https://api.vercel.com` origin, configured team/project scope, bearer authentication, bounded timeouts, validated responses and sanitized application errors. Verification is rate limited. It does not blindly retry provider mutations: a later verification first reads the project-domain resource to resolve uncertain outcomes. Listings use stored state only. There is no scheduled reconciler, so external DNS/provider changes are detected on explicit verification; no automatic freshness expiry is claimed. HTTPS readiness uses Vercel project association plus `GET /v6/domains/{domain}/config` evidence and a short HEAD/TLS probe pinned to a resolved public IP, without following redirects or reading response content.

Provider removal is project-scoped (`DELETE /v9/projects/{project}/domains/{domain}`); it does not delete the domain from Vercel or alter DNS. Primary selection remains limited to active domains. Custom entitlement loss falls back to the default hostname without deleting provider configuration. Domain operations do not publish or edit website content.

Wildcard deployment prerequisite: the shared Vercel public website project must have `*.studentconnect.com` attached and the DNS authority must route the wildcard to that project. Vercel requires DNS control for wildcard certificate issuance, via Vercel nameservers or delegated certificate validation. Explicit root, `www`, CRM, Student Portal, API, email and other service records must be preserved. This task makes no DNS or nameserver changes. Public DNS lookups during implementation resolved the root and listed `crm`, `student`, and `api` names to A records, while `alpha.web.studentconnect.com` had no A response; DNS resolution alone does not prove project association or actual deployments. The previous nested hostname is superseded for newly generated hosts; deploy operators must plan redirects for any previously published nested URLs before cutover.

Credential setup: provision a Vercel token scoped to the shared website project/team with only required project-domain permissions, set `VERCEL_API_TOKEN`, `VERCEL_TEAM_ID`, and `VERCEL_WEBSITE_PROJECT_ID` server-side, and rotate the token through the Vercel dashboard and deployment secret store. Do not put values in `.env.example` or return them in API responses.

## WEB-BE-08 public content

Public global configuration, page sections, course catalogue/details, and controlled media are documented in [`public-websites.md`](public-websites.md). Public endpoints consume only `published_config`, check current availability and safety restrictions, and return no-store allowlisted projections. The existing hostname resolver remains `/v1/public/websites/resolve`.

## WEB-BE-02 templates and configuration

`GET /v1/institutes/:instituteId/website/templates` requires `website.read`. It returns the code-managed `modern` registry: supported pages, section types per page, layout options, fonts and appearance options.

`GET /v1/institutes/:instituteId/website/configuration` requires `website.read`, returns the complete draft configuration, current `revision`, and an `upgrade_available` flag. Minimal WEB-BE-01 drafts are normalized to schema version 2 in the response while preserving identity, institute defaults and supported prior branding/contact values. The read does not write or increment revision.

`PUT /v1/institutes/:instituteId/website/configuration` requires `website.manage`, active subscription and `website.enabled`. Body shape:

```json
{
  "expected_revision": 1,
  "configuration": {
    "schema_version": 2,
    "template": "modern",
    "branding": { "display_name": "Example Institute", "logo_asset_id": null, "favicon_asset_id": null },
    "appearance": { "primary_color": "#1f4b99", "secondary_color": "#f0a23b", "font": "modern-sans", "option": "clean" },
    "header": { "layout": "standard", "show_branding": true, "show_enquiry_cta": true, "enquiry_cta_label": "Enquire now", "show_public_contact": false, "show_student_portal_link": false },
    "navigation": [ { "page": "home", "label": "Home", "visible": true }, { "page": "about", "label": "About", "visible": true }, { "page": "courses", "label": "Courses", "visible": true }, { "page": "faculty", "label": "Faculty", "visible": true }, { "page": "contact", "label": "Contact", "visible": true } ],
    "pages": [
      { "type": "home", "enabled": true, "sections": [] },
      { "type": "about", "enabled": true, "sections": [] },
      { "type": "courses", "enabled": true, "sections": [] },
      { "type": "course_details", "enabled": true, "sections": [] },
      { "type": "faculty", "enabled": true, "sections": [] },
      { "type": "achievements", "enabled": true, "sections": [] },
      { "type": "contact", "enabled": true, "sections": [] }
    ],
    "testimonials": [],
    "footer": { "layout": "standard", "institute_description": "", "show_quick_links": true, "show_contact": true, "show_social_links": false, "copyright_text": "© 2026 Example Institute", "privacy_link_enabled": true },
    "contact": { "phone": null, "email": "info@example.test", "address": null, "city": null, "state": null, "postal_code": null, "country_code": "US", "whatsapp_number": null, "whatsapp_message": "Hello, I would like to know more.", "social_links": [] },
    "lead_generation": { "enabled": true },
    "privacy": { "policy_mode": "institute_managed" },
    "seo": { "indexing_enabled": true, "default_title": null, "default_description": null, "social_image_asset_id": null, "google_verification": null, "pages": {} }
  }
}
```

The Home page default created by the server contains all ten supported sections; the abbreviated section arrays above are valid because sections can be removed from a draft. A valid save conditionally updates the row where `draft_revision` equals `expected_revision`, increments the revision once (including identical submissions) and returns the stored configuration. Stale writes return `409 WEBSITE_DRAFT_REVISION_CONFLICT`. Requests are limited to 64 KB. Published configuration and lifecycle fields are never written by this endpoint.

Schema v2 contains `branding`, `appearance`, `header`, `navigation`, `pages`, `testimonials`, `footer`, `contact`, `lead_generation`, `privacy` and `seo`. Colors are six digit hex; fonts are `modern-sans`, `classic-serif` or `geometric-sans`; appearance options are `clean`, `warm` or `bold`. Page and section types are code managed. Arbitrary external navigation, assets, HTML/CSS/JS and non-empty cross-module profile references are rejected/deferred until their owning tasks provide validation.

WEB-BE-10 expands `seo` to `indexing_enabled`, nullable plain-text `default_title`/`default_description`, nullable `social_image_asset_id`, nullable Google HTML verification token, and fixed page overrides under `pages` (`home`, `about`, `courses`, `faculty`, `achievements`, `contact`). The new configuration default is indexing enabled; the former `mode: deferred` shape remains readable and normalizes to these defaults. Titles and descriptions are bounded plain text, not guaranteed search-engine display lengths. Canonical destinations are always derived by the server from the current effective primary hostname and a fixed route.

Course SEO remains part of `PUT /v1/institutes/:instituteId/website/courses/:courseId` in the profile `seo` object: `title`, `description`, and optional nullable `social_image_asset_id`. Social image IDs must refer to available assets classified `social_share` or `marketing` on the same website. All edits increment the existing draft revision and require normal publication before public use.

## WEB-BE-03 profile selections

WEB-BE-03 profile selections reference `website_courses.id`, `website_faculty.id` and `website_branches.id`. Each reference must belong to the current website and be visible; faculty references also require current consent. See [`website-content-profiles.md`](website-content-profiles.md) for profile management APIs.

## WEB-BE-04 media references

WEB-BE-04 enables owned website asset IDs in branding, hero/about sections and course/faculty/branch profiles. Asset management and authenticated previews are documented in [`website-media.md`](website-media.md). Anonymous media delivery remains disabled until publication and public rendering provide context.

## WEB-BE-06 preview and lifecycle

All lifecycle routes require institute authentication and resolved institute context. `expected_revision` is the website draft revision and must be positive. Preview responses are `private, no-store` and `X-Robots-Tag: noindex, nofollow, noarchive`; signed media previews are short-lived and remain authenticated.

### Preview

`GET /v1/institutes/:instituteId/website/preview` requires `website.read`, `website.preview`, `website.content.read`, an active subscription and `website.enabled`. It returns normalized draft configuration, eligible composed content, effective navigation, readiness errors/warnings, suppressed content, effective availability and short-lived URLs for eligible media. It does not change publication state.

### Publish or republish

`POST /v1/institutes/:instituteId/website/publish` requires `website.read`, `website.publish`, `website.content.read`, an active subscription, `website.enabled`, and an active institute. Body:

```json
{ "expected_revision": 7 }
```

Publication validates the draft and its current relational content, then sends one versioned snapshot to the `publish_website` transaction. The transaction locks the website, checks the expected revision and current entitlement, rechecks profile and revocation state, stores `published_config`, advances `published_revision`, and updates timestamps atomically. The first successful publication sets `first_published_at`; this locks the slug. Republish replaces the snapshot and preserves the first timestamp. A stale request returns `WEBSITE_DRAFT_REVISION_CONFLICT` (409). Blocking issues return `WEBSITE_PUBLICATION_BLOCKED` (409) with `details` entries containing `code`, `path`, and `message`.

### Unpublish

`POST /v1/institutes/:instituteId/website/unpublish` requires `website.read` and `website.unpublish`; it deliberately does not require subscription or website entitlement. Body is `{ "expected_revision": 7 }`. It sets status to `unpublished` while preserving draft configuration, the published snapshot, revision and first-publication history. Repeating an unpublish is safe. A draft that has never been published returns `WEBSITE_NOT_PUBLISHED` (409). Republish is an explicit separate action.

### Emergency revocation

`POST /v1/institutes/:instituteId/website/revocations` requires `website.read` and `website.content.revoke`, without subscription or website entitlement. Body example:

```json
{ "target_type": "faculty_profile", "target_id": "20000000-0000-4000-8000-000000000006", "reason": "Consent concern reported" }
```

Supported targets are `course_profile`, `faculty_profile`, `branch_profile`, `achievement`, `testimonial`, and `asset`. Profile/achievement/testimonial suppressions are durable, tenant-scoped, audited and permanent. They do not alter underlying consent. Asset revocation delegates to WEB-BE-04's existing asset lifecycle. Normal draft edits cannot clear a suppression; use the established profile/achievement/testimonial workflow to create a new eligible record. Unknown or cross-tenant targets fail without disclosing another tenant's data.

### Snapshot contract

The preview `snapshot` and stored `published_config` share one strict, versioned rendering shape. Example (shortened values, complete top-level contract):

```json
{
  "schema_version": 2,
  "template": "modern",
  "branding": { "display_name": "Northside Academy", "logo_asset_id": null, "favicon_asset_id": null },
  "appearance": { "primary_color": "#1f4b99", "secondary_color": "#f0a23b", "font": "modern-sans", "option": "clean" },
  "header": { "layout": "standard", "show_branding": true, "show_enquiry_cta": true, "enquiry_cta_label": "Enquire now", "show_public_contact": false, "show_student_portal_link": false },
  "navigation": [{ "page": "home", "label": "Home", "visible": true }],
  "pages": [{ "type": "home", "enabled": true, "sections": [] }],
  "seo": { "title": "Northside Academy", "description": "" },
  "testimonials": [],
  "snapshot_schema_version": 1,
  "draft_revision": 7,
  "website_identity": { "id": "10000000-0000-4000-8000-000000000001", "slug": "northside-academy", "display_name": "Northside Academy" },
  "effective_navigation": [{ "page": "home", "label": "Home", "visible": true }],
  "content": { "courses": [], "faculty": [], "branches": [], "achievements": [], "testimonials": [] },
  "asset_references": []
}
```

Composed course, faculty, branch, achievement and testimonial rows use explicit allowlists. Operational course fees, student identity/contact data, private file paths, faculty consent evidence and testimonial consent evidence are never included. Faculty/student photos are not introduced by this contract. Current operational status, consent, asset lifecycle, institute status, entitlement and emergency suppression must be checked again by future public delivery; a stored snapshot alone is not authorization.

### Availability and public delivery boundary

Management overview reports `effective_availability` based on published status, active institute, current business operations, current `website.enabled` entitlement and valid snapshot marker. Renewal may make a still-published website available again, but does not publish a changed draft or reverse manual unpublication. This reports backend eligibility only; it does not assert a working hostname or hosting.

WEB-BE-08 must use tenant-aware cache keys, snapshot revision and effective availability, and apply live safety checks or verified invalidation before serving content. It must account for immediate profile/consent/achievement/asset revocation and must not place authenticated preview content in public caches. There is no anonymous website or media delivery in WEB-BE-06. Existing public enquiry routes are unchanged and remain governed by their existing subscription/entitlement checks.

Lifecycle errors also include `INSTITUTE_UNAVAILABLE` (403), `WEBSITE_ENTITLEMENT_UNAVAILABLE` (403), `WEBSITE_CONTENT_BECAME_INELIGIBLE` (409), `WEBSITE_PROFILE_BECAME_INELIGIBLE` (409), `WEBSITE_SNAPSHOT_INVALID` (400), and `WEBSITE_REVOCATION_INVALID` (400).

## M05-ENV-01 — environment-aware website addresses

Website overview and domain summaries include `default_domain_suffix` and `default_website_url`; domain summaries also include `effective_primary_url`. These values come from backend environment configuration and are the source for the CRM slug suffix, visit, and copy actions. Primary-domain mutation responses also return the resulting `effective_primary_url`.

Configure `WEBSITE_BASE_DOMAIN` as a bare hostname. For local development, use `WEBSITE_BASE_DOMAIN=localhost`, `WEBSITE_PROTOCOL=http`, and `WEBSITE_PORT=3002`; the default website address is `http://{slug}.localhost:3002` and the slug suffix is `.localhost:3002`. Only one valid, non-reserved slug label is accepted. Production requires a public base domain, HTTPS, and no website port. `WEBSITE_PREVIEW_ORIGIN` remains a separate origin setting for the local website application (for example, `http://localhost:3002`).

Default hostname resolution does not require Vercel credentials. Missing Vercel configuration only disables custom-domain management.
