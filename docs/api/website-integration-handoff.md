# Website Backend Integration Handoff — WEB-BE-12

This index consolidates the implemented website API contracts for CRM and the future shared Next.js public website. Detailed schemas, examples, errors, permissions and lifecycle rules remain in the linked module references.

## API references

| Capability | Contract |
| --- | --- |
| Website identity, templates, configuration, preview, publish/unpublish, revocation and domains | [`websites.md`](websites.md) |
| Course, faculty and branch marketing profiles | [`website-content-profiles.md`](website-content-profiles.md) |
| Website asset upload, preview, replacement, removal and revocation | [`website-media.md`](website-media.md) |
| Achievement selection, testimonials and marketing content | [`website-achievements-testimonials.md`](website-achievements-testimonials.md) |
| Public website shell, pages, courses, assets, enquiries, SEO and sitemap data | [`public-websites.md`](public-websites.md) |

The backend implements **50 website HTTP endpoints**: **42 authenticated institute management endpoints** under `/v1/institutes/:instituteId/website`, and **8 public endpoints**. Public endpoints are hostname resolution plus seven slug-addressed content routes. The count is route handlers, not distinct concepts or database RPCs.

## CRM integration

All management routes use the authenticated institute member and trusted institute context. The route `:instituteId` is checked by existing institute authorization; clients must not send a substitute institute or website identifier in request bodies. Reads use `website.read` or `website.content.read`; writes use `website.manage`, `website.content.manage`, `website.publish`, `website.unpublish`, `website.preview`, `website.content.revoke`, or `website.consent.manage` as specified by each endpoint. Website configuration, content management, preview and publication require `website.enabled` and eligible subscription state. Unpublish, consent withdrawal and emergency revocation remain available under their documented permissions without requiring the website entitlement. Custom domain changes additionally require `website.custom_domain`.

CRM workflow:

1. Initialize via `POST /v1/institutes/:instituteId/website/initialize`; read overview and slug availability/update through the identity endpoints.
2. Load the template registry, then read and revision-update the full configuration. Fixed pages and sections are schema-validated JSON configuration; page/blog CRUD endpoints do not exist.
3. Manage course/faculty/branch marketing profiles through the website profile endpoints. Reuse operational course, professor and branch APIs for operational records. Website profile changes never create or modify those records.
4. Select only eligible achievements from the academic achievements API; manage testimonials and consent through website endpoints. Consent evidence is server-owned.
5. Upload, preview, classify, remove or revoke website assets through the website media endpoints. Do not use private academic file routes for public website media.
6. Read `GET /website/preview`, address blocking validation errors and warnings, then call publish with the preview’s `draft_revision` as `expected_revision`. Handle revision conflicts by reloading and reviewing before retry. Unpublish is explicit and does not require publishing again automatically.
7. Manage website SEO within validated configuration and course profile SEO overrides. SEO values become public only through publication; current safety rules can still suppress a published reference.
8. For enquiries, use existing CRM enquiry/follow-up/admission workflows. Website intake records source and attribution in the existing enquiry model; there is no separate website lead or admission system.
9. Manage domains through list/register/detail/verify/primary/delete. Registration returns a per-claim StudentConnect TXT challenge. Display its record name/value exactly. Vercel instructions are provider-derived; domain states remain pending until ownership, provider, DNS and HTTPS checks pass.

All update bodies and responses are documented in the module references. Revisioned writes require the current integer `expected_revision`; identifiers are UUIDs unless the contract explicitly uses a slug or branch code. Do not treat a successful draft write as publication.

## Public Next.js integration

The future public application is one shared deployment. It consumes backend APIs and does not query private operational database tables.

1. Resolve an incoming hostname through `GET /v1/public/websites/resolve?hostname=<normalized-host>`. The backend uses the explicit query value, not `Host` or forwarded host headers. Use the returned website slug and `primary_hostname`; redirect to the effective primary hostname only within the trusted StudentConnect domain resolution result. Do not accept an arbitrary redirect destination.
2. Fetch `GET /v1/public/websites/:slug` for the published shell, branding, navigation, contact/privacy/lead configuration and SEO fields.
3. Fetch enabled page sections through `/pages/:page`, course catalogue/details through `/courses` and `/courses/:courseSlug`, and public images only from `/assets/:assetId`.
4. Submit forms only through `POST /v1/public/websites/:slug/enquiries`. Phone, email and WhatsApp links are contact actions, not enquiry submissions.
5. Use returned canonical/SEO metadata. Backend sitemap data is JSON at `/sitemap`; Next.js may render `sitemap.xml`, `robots.txt`, HTML metadata, Open Graph tags and structured data from approved API values. The backend does not claim to generate those HTML/XML artifacts or verify Google indexing.
6. Respect unavailable 404s and no-store responses. Do not cache across slugs or cache around unpublication, suspension, entitlement loss, consent withdrawal, asset revocation, course ineligibility or domain disconnection. Avoid shared ISR output until an invalidation design covers these live safety checks.
7. Draft preview is a private CRM endpoint with short-lived authorized media previews and noindex headers. It is not a public rendering API or share-token flow.

Production prerequisites include the shared Vercel project, configured server-only project/team token, attached `*.studentconnect.com`, DNS routing and wildcard certificate validation. Existing root, CRM, Student Portal, API and mail records must remain intact. No production DNS, Vercel resources or public Next.js deployment were changed or verified by WEB-BE-12.
