# WEB-BE-08 — Public Website Content APIs

All paths below are mounted under `/v1`. Public content is projected from the current `institute_websites.published_config` snapshot. Draft configuration is never read by these endpoints. Responses use `{ "data": ... }` envelopes and `Cache-Control: no-store` so current availability, consent, emergency suppression and asset revocation are checked on each request.

The slug must be the exact initialized website slug. The public context loader validates the published snapshot, checks `website_public_availability`, obtains current eligible profile, achievement, testimonial and asset references through the service-only `website_public_content_safety` projection, and resolves the current effective primary hostname through WEB-BE-07. Unknown and unavailable websites return the same generic 404. A caller supplied slug is not accepted as a substitute for hostname resolution by the frontend: resolve the trusted hostname first, then use the returned slug.

## Global configuration

`GET /v1/public/websites/:slug` returns application shell data without page bodies or internal IDs:

```json
{
  "data": {
    "slug": "northside-academy",
    "content_revision": 7,
    "template": "modern",
    "branding": {
      "display_name": "Northside Academy",
      "logo_url": "/v1/public/websites/northside-academy/assets/20000000-0000-4000-8000-000000000001",
      "favicon_url": null
    },
    "appearance": { "primary_color": "#1f4b99", "secondary_color": "#f0a23b", "font": "modern-sans", "option": "clean" },
    "header": { "layout": "standard", "show_branding": true, "show_enquiry_cta": true, "enquiry_cta_label": "Enquire now", "show_public_contact": false, "show_student_portal_link": false },
    "navigation": [{ "page": "home", "label": "Home", "visible": true }],
    "footer": { "layout": "standard", "institute_description": "Local classes with personal support", "show_quick_links": true, "show_contact": true, "show_social_links": true, "copyright_text": "© 2026 Northside Academy", "privacy_link_enabled": true },
    "contact": { "phone": "+15551234567", "email": "hello@example.edu", "address": "10 Main Street", "city": "Boston", "state": "MA", "postal_code": "02110", "country_code": "US", "whatsapp_number": null, "whatsapp_message": "Hello, I would like to know more.", "social_links": [] },
    "lead_generation": { "enabled": true, "success_message": "Thank you for your enquiry. Our team will contact you shortly.", "floating_whatsapp_enabled": true, "mobile_call_enabled": true, "email_enabled": true },
    "privacy": { "policy_mode": "institute_managed", "sections": [] },
    "effective_primary_hostname": "northside-academy.web.studentconnect.com"
  }
}
```

Only fields supported by the existing configuration are returned. Website SEO configuration is still `mode: deferred`, so the endpoint does not invent default title/description fields. Course SEO title/description are returned by course detail. WEB-BE-10 owns the broader SEO contract.

## Published pages

`GET /v1/public/websites/:slug/pages/:page` supports `home`, `about`, `courses`, `faculty`, `achievements`, and `contact`. `course_details` is a publication configuration page but is intentionally served through the dedicated course detail route. Unknown and disabled pages return `404 PUBLIC_PAGE_NOT_FOUND`.

The response has the requested page, the published navigation label when present, and enabled sections in published order. Each section is an explicit public projection. Reference arrays become `courses`, `faculty`, `branches`, or `achievements` objects after live eligibility filtering. Those objects use course slugs or branch codes, not operational IDs. Optional unavailable image references are `null`.

```json
{
  "data": {
    "page": "home",
    "title": "Home",
    "sections": [
      { "type": "hero", "layout": "split", "heading": "Learn with confidence", "description": null, "cta_label": "Explore courses", "cta_action": "courses", "image_url": "/v1/public/websites/northside-academy/assets/20000000-0000-4000-8000-000000000001" },
      { "type": "featured_courses", "layout": "cards", "heading": "Popular courses", "description": null, "courses": [{ "slug": "advanced-math", "name": "Advanced Math", "short_description": "Small classes", "duration": { "value": 12, "unit": "weeks" }, "cover_image_url": null, "price": { "mode": "starting_from", "amount": 180 } }] }
    ]
  }
}
```

Content ids, hidden section data, unselected content, and currently ineligible references are not returned. Empty optional sections remain present with empty arrays so the frontend can follow the published layout.

## Course catalogue and details

`GET /v1/public/websites/:slug/courses` requires the published Courses page to be enabled. Query parameters are `limit` (1–50, default 20), `offset` (0–100000, default 0), `search` (up to 100 characters), and `branch_code` (2–40 characters). Eligibility and filters are applied before pagination totals. The published course ordering is preserved; new snapshots carry `display_order`, while older snapshots retain their stored order.

```json
{
  "data": {
    "items": [{
      "slug": "advanced-math",
      "name": "Advanced Math",
      "short_description": "Small classes",
      "duration": { "value": 12, "unit": "weeks" },
      "description": "Published marketing description",
      "eligibility": "Open entry",
      "highlights": [],
      "cover_image_url": null,
      "price": { "mode": "hidden", "amount": null },
      "available_branch_codes": ["BR-0001"],
      "enquiry_reference": { "course_slug": "advanced-math", "branch_codes": ["BR-0001"] },
      "seo": { "title": "Advanced Math", "description": null }
    }],
    "pagination": { "limit": 20, "offset": 0, "total": 1, "has_more": false }
  }
}
```

`GET /v1/public/websites/:slug/courses/:courseSlug` requires both the published Courses and course details pages to be enabled. It performs exact lookup in the published snapshot. A draft slug change has no public effect until republishing. Hidden marketing price is returned as `{ "mode": "hidden", "amount": null }`; operational fees are never used.

Both catalogue and detail projections exclude internal profile and operational IDs. Branch selections for WEB-BE-09 use the public `branch_ref` value (the branch code) and course slug. WEB-BE-09 must resolve these references against the current published and eligible website context before creating an enquiry.

## Other public content

Faculty, branch, achievement and testimonial content appears only in enabled published page sections:

- Faculty returns public display name, designation, qualification, experience, specializations, biography and an eligible `photo_url`. Current professor status and consent are checked on every request.
- Branches return public branch code as `branch_ref`, name/address, configured public contact fields, opening hours, map link, description and an eligible cover URL. Inactive or revoked branches are removed from course availability too.
- Achievements return only approved presentation fields. Student identity, raw results, guardian information and verification evidence are excluded.
- Testimonials return approved author display, type, text, optional course/designation and rating. Testimonial photos remain unsupported by the existing publication schema and are always omitted.

Current operational content, consent and suppression state only remove content from a snapshot; newer operational or draft values never replace published values.

Sanitized optional page responses use the same section envelope. Faculty sections contain only public presentation fields and a controlled media URL:

```json
{ "data": { "page": "faculty", "title": "Our faculty", "sections": [{ "type": "faculty_showcase", "layout": "cards", "heading": "Meet our teachers", "description": null, "faculty": [{ "display_name": "A. Teacher", "designation": "Mathematics Faculty", "qualification": "M.Sc.", "experience_years": 8, "specializations": ["Algebra"], "biography": "Small group teaching", "photo_url": "/v1/public/websites/northside-academy/assets/20000000-0000-4000-8000-000000000001", "photo_alt_text": "A. Teacher" }] }] } }
```

Achievements, testimonials and contact pages follow the same envelope. Achievement examples omit student identity; testimonial photos are unsupported:

```json
{ "data": { "page": "achievements", "title": "Achievements", "sections": [{ "type": "achievements", "layout": "cards", "heading": "Student success", "description": null, "achievements": [{ "category": "award", "title": "Regional finalist", "achievement_source": "Regional Mathematics League", "description": "Finalist in the 2025 event", "year": 2025, "marketing_description": "Recognized for outstanding problem solving" }] }, { "type": "testimonials", "layout": "quotes", "heading": "Families say", "description": null, "presentation": "cards", "testimonials": [{ "author_name": "Parent", "author_type": "parent", "text": "Supportive teachers and clear progress updates.", "course_or_designation": null, "rating": 5, "photo_url": null }] }] } }
```

```json
{ "data": { "page": "contact", "title": "Contact", "sections": [{ "type": "contact", "layout": "standard", "heading": "Get in touch", "description": null, "show_phone": true, "show_email": true, "show_address": true, "show_map": false }] } }
```

## Controlled media

`GET /v1/public/websites/:slug/assets/:assetId` is the only public image delivery path. The asset must be referenced by eligible published content, belong to that website, remain available and unrevoked, and match its private `shared_files` row and storage object. Only JPEG, PNG, and WebP images up to the WEB-BE-04 10 MiB limit are served. The handler downloads a bounded object from the private website bucket, rechecks the website revision and asset eligibility before sending bytes, and sets validated `Content-Type`, `Content-Length`, `Content-Disposition: inline`, `X-Content-Type-Options: nosniff`, and `Cache-Control: no-store`. No signed storage URL, path, arbitrary URL, student document or provider credential is returned.

Successful media requests return image bytes directly rather than a JSON envelope. An unavailable website returns the generic error envelope below for content and media routes alike:

```json
{ "error": { "code": "WEBSITE_NOT_FOUND", "message": "Website not found" } }
```

Faculty photo assets are usable only while current faculty eligibility and consent remain valid. A marketing asset that is also a faculty photo is denied if that faculty consent is withdrawn, even if another published section references the same asset. Student and testimonial author photos remain unsupported. A response already downloaded by a third party cannot be recalled.

## Errors, rate limits and caching

Unknown or unavailable websites return `{ "error": { "code": "WEBSITE_NOT_FOUND", "message": "Website not found" } }` with status 404. Unknown or disabled pages and unavailable courses also return 404 without exposing private reasons. Invalid bounded catalogue filters return 400. Missing, revoked, unreferenced, cross-tenant or unsupported media returns the same `404 PUBLIC_ASSET_NOT_FOUND`.

Public content routes are limited to 120 requests per minute per IP; image delivery is limited to 60 per minute per IP using the existing in-process rate limiter. Public content and images are `no-store`; no shared cache or CDN is introduced. The Next.js frontend must not cache route data or rendered pages across websites and must revalidate before serving content after publication, consent, revocation, unpublication, entitlement or domain changes. The existing `/v1/public/websites/resolve` endpoint remains mounted before the dynamic content routes and continues to own hostname-to-slug resolution.

## WEB-BE-09 — public enquiry intake

`POST /v1/public/websites/:slug/enquiries` creates an enquiry through the existing `student_enquiries` domain. The frontend resolves its hostname with `GET /v1/public/websites/resolve?hostname=...`; intake then checks the current published snapshot, effective availability and published `lead_generation.enabled` flag. Draft form or privacy changes have no public effect before publication. A nonempty published privacy section is required.

The form accepts public course slugs and branch codes (`branch_ref`) from published, currently eligible content. The database resolves those references to operational IDs under the website row lock, then verifies the live course/branch relationship and published availability. Both selections are optional. Contact consent and privacy acknowledgement must each be explicitly `true`; the server records timestamps and a SHA-256 reference to the published privacy configuration.

Example request:

```json
{
  "student_name": "Avery Student",
  "phone": "+14155550123",
  "email": "avery@example.test",
  "course_slug": "advanced-math",
  "branch_ref": "BR-0001",
  "message": "Please share the next start date.",
  "consent": { "contact_allowed": true, "privacy_acknowledged": true },
  "attribution": {
    "hostname": "northside-academy.web.studentconnect.com",
    "landing_path": "/courses/advanced-math",
    "referrer": "https://search.example/results",
    "utm_source": "search",
    "utm_medium": "cpc",
    "utm_campaign": "spring-intake"
  },
  "idempotency_key": "visitor-session-2026-04"
}
```

Example response (`201` new submission, `200` replay):

```json
{ "data": { "accepted": true, "message": "Thank you for your enquiry. Our team will contact you shortly.", "replayed": false } }
```

No enquiry, student, institute or assignment IDs are returned. `Idempotency-Key` may replace the body key. Existing 5-minute duplicate detection and tenant-scoped idempotency are reused; a replay does not replace original attribution or consent. The request is limited to 32 KiB and existing honeypot handling applies. Rate limits are 15 requests per minute per website/IP and 30 per minute per IP. Responses are `no-store`.

Attribution accepts only `hostname`, `landing_path`, `referrer`, and `utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, `utm_term`. Hostnames must match the effective default hostname or an active verified custom hostname owned by this website. Landing paths must be relative paths without query/hash components. Referrers must be HTTP(S), contain no credentials, and are persisted without query/hash. UTM fields are bounded plain text; no click analytics or third-party tracking is performed.

The response message is the published `lead_generation.success_message`. The configuration also exposes `floating_whatsapp_enabled`, `mobile_call_enabled`, and `email_enabled`; public contact details and WhatsApp message remain in published `contact`. CTA actions are restricted by the website configuration schema to supported actions such as `contact`, `courses` and `enquiry`. These settings provide display behavior only; clicks do not create enquiries.

Authorized CRM enquiry list and detail responses expose nullable `website_attribution`; consent timestamps and policy reference are not included. Existing follow-up and admission conversion routes continue to operate. The legacy `POST /v1/public/institutes/:instituteSlug/enquiries` contract is retained. If an institute has an initialized website, database guards enforce current website availability, published lead-form enablement and public branch/course eligibility for public website-originated records. Institutes without an initialized website retain previous legacy behavior.

Public intake errors use the standard envelope: `400 VALIDATION_ERROR`, `400 INVALID_COURSE_SELECTION`, `400 INVALID_BRANCH_SELECTION`, `400 COURSE_BRANCH_INCOMPATIBLE`, `409 IDEMPOTENCY_KEY_REUSE`, `404 PUBLIC_ENQUIRY_UNAVAILABLE`, `404 WEBSITE_NOT_FOUND`, `413 PAYLOAD_TOO_LARGE`, `429 RATE_LIMIT_EXCEEDED`, or generic `503 PUBLIC_ENQUIRY_UNAVAILABLE` when published privacy content cannot be used. Internal subscription and suspension reasons are not returned.
