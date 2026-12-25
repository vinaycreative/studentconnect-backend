# WEB-BE-10 — Website SEO Configuration

**Milestone:** 05 — Institute Landing Page & Public Website  
**Module:** Websites  
**Status:** Implemented locally on `feat/web-be-10-website-seo`

## Persistence and configuration

SEO remains in the existing website draft JSON configuration and `website_courses.seo` JSONB. No database table or migration was added. `PUT /website/configuration` manages global and fixed-page fields; course overrides use the existing website course profile endpoint. Both use the existing permissions, website entitlement, asset ownership validation, expected draft revision and publication transaction.

Global configuration fields are `indexing_enabled` (default `true`), nullable `default_title`, `default_description`, `social_image_asset_id`, `google_verification`, and a strict `pages` object. Supported page keys are `home`, `about`, `courses`, `faculty`, `achievements`, and `contact`; each may contain `title`, `description`, and `social_image_asset_id`. The older `seo: { mode: "deferred" }` shape remains accepted and normalizes to current defaults. There was no previously configured indexing preference; current default is enabled. Explicit settings stay unchanged until saved.

Course overrides support `title`, `description`, and `social_image_asset_id` in the existing course profile `seo` field. Metadata fields are bounded plain text with markup rejected. Verification tokens accept only a bounded token alphabet, not HTML. Canonicals and robots values are server-controlled and cannot be set by tenants.

Social image IDs use the existing `social_share` asset classification (or approved `marketing` assets), and are checked for same website/institute ownership and underlying private file availability when saved. Snapshot composition adds SEO references to existing `asset_references`, so WEB-BE-08's service-only safety projection and controlled media route handle publication eligibility, current revocation and file safety. Disabled page SEO images are not added to public asset eligibility. Course personal/faculty photos are never used as fallback.

## Publication and fallback behavior

The draft configuration and existing publication snapshot are authoritative. SEO changes have no public effect until publication. Legacy snapshots continue to parse with deterministic defaults; no draft value is copied into an old published snapshot. Current website availability, current primary domain, content revocation and asset eligibility are evaluated on each public request.

Precedence is deterministic:

- Global title: configured title, then published website display name.
- Global description: configured description, published footer institute description, enabled About/Home published marketing text, then `null`.
- Page title: page override, then global title for home or `<published page label> | <website display name>`.
- Page description: page override, About introduction or first enabled section description, relevant published course short description or achievement marketing description, then global description.
- Course title: course override, then `<published course name> | <website display name>`.
- Course description: course override, published short description, published long description, then global description.
- Global image: eligible global social image, then eligible published logo.
- Page image: eligible page image, resolved global image.
- Course image: eligible course social image, eligible published cover image, resolved global image.

An unavailable or revoked selected image is omitted immediately; no signed URL or storage path is published. Canonical URLs always use HTTPS, the current effective primary hostname and fixed routes. Home uses `/`; supported page paths use `/<page>`; course detail uses `/courses/<published-slug>`. Query strings, fragments and external canonical URLs are never accepted. Domain preference changes immediately affect canonical and sitemap hostnames without content republication.

## Public contracts

`GET /v1/public/websites/:slug` adds resolved global `seo` fields: title, description, social image URL, indexing preference, robots directive and published Google verification token. Existing effective primary hostname remains in the response.

`GET /v1/public/websites/:slug/pages/:page` and `GET /v1/public/websites/:slug/courses/:courseSlug` add resolved title, description, canonical URL, social image URL, indexing preference and robots directive. A disabled page or unavailable course continues to return 404 and has no SEO response.

`GET /v1/public/websites/:slug/sitemap` returns `{ data: { hostname, indexing_enabled, urls: [{ loc }] } }`. It includes enabled fixed pages in deterministic order and eligible published course detail routes sorted by snapshot display order. Course URLs require both Courses and course-details pages enabled. URLs are de-duplicated, use only the current primary hostname and omit query parameters. No `lastmod` is returned because reliable route-specific modification timestamps do not exist. Indexing disabled leaves public pages available with `noindex,follow` and returns an empty URL list. Unavailable websites return the standard generic 404.

All public SEO endpoints use current availability/safety checks, the existing public request rate limiter and `Cache-Control: no-store`. SEO APIs do not expose domain verification challenges or private subscription details.

## Google verification and structured data

The token supports future HTML `<meta name="google-site-verification">` rendering after publication. Storing it does not confirm Google verification. Search Console Domain properties need their applicable DNS verification, which is separate from this token. There is no OAuth, Search Console API, sitemap submission, analytics or rankings integration.

No JSON-LD is generated by the backend. Existing public global, page, branch and course projections provide the future frontend with approved organization identity/contact/address and course content. The frontend must not invent review counts, ratings, accreditation, awards, rankings, results, offers or operational fees.

## Future Next.js integration

Generate title/description metadata, canonical links, Open Graph metadata and image URLs from the resolved public responses. Escape metadata values before HTML rendering. Render `noindex,follow` when indexing is disabled and render the Google verification token only from published global response data. Generate `/sitemap.xml` from the JSON sitemap inventory; robots.txt remains frontend-owned and is not access control. Keep authenticated previews private, no-store and noindex. Resolve hostname before render, redirect secondary domains to the current primary host, and avoid cross-tenant/host shared output caching. Current domain or safety changes require revalidation rather than relying on stored HTML.

## Verification

WEB-BE-10 unit tests cover schema defaults, legacy deferred normalization, page key restrictions, plain text bounds, token validation, asset ID shape and course metadata fields. The local WEB-BE-08 Supabase/Storage integration now verifies published global/page/course metadata, deterministic canonical URLs, sitemap ordering and contents, draft isolation, page/course exclusion, asset revocation, noindex behavior, and unavailable sitemap responses. Regression results are recorded in `docs/STATE.md` and the final WEB-BE-10 report.
