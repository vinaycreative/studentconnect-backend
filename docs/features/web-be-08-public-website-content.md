# WEB-BE-08 — Public Website Content APIs

## Architecture

Public website routes use the exact website slug from WEB-BE-07 resolution. A shared context loader reads the current published snapshot, validates it with `websiteSnapshotSchema`, calls the service-only `website_public_content_safety` projection, checks the returned published revision, and resolves the current effective primary hostname. It also confirms eligible asset objects still exist in the private bucket. Missing, unpublished, invalid or unavailable sites return a uniform 404.

The database projection reuses WEB-BE-06's authoritative current availability and content eligibility functions for courses, faculty, branches, achievements, testimonials and assets. It batches the current eligible ID sets into one service-role RPC. Controllers then project the published values through explicit allowlists; they never return raw snapshots or database rows. Unsafe/missing optional content is suppressed without replacing it from current draft or operational data.

## Endpoints

- `GET /v1/public/websites/:slug` returns global published shell configuration, public contact/privacy/lead settings, enabled navigation, content revision and current effective primary hostname.
- `GET /v1/public/websites/:slug/pages/:page` supports home, about, courses, faculty, achievements and contact. It returns enabled sections in stored order and embeds selected eligible projected content. Unknown or disabled pages return 404.
- `GET /v1/public/websites/:slug/courses` returns eligible published courses, bounded `limit`, `offset`, `search` and `branch_code` filters, plus safe pagination totals.
- `GET /v1/public/websites/:slug/courses/:courseSlug` performs an exact published-slug lookup and requires both Courses and course-details pages enabled.
- `GET /v1/public/websites/:slug/assets/:assetId` is the controlled private-storage delivery route.

Course pricing uses only snapshot marketing values. Hidden prices return `amount: null`; operational fees and billing information are never read. Course and branch enquiry references for WEB-BE-09 are the published course slug and branch code (`branch_ref`). They must be revalidated server-side when an enquiry is created.

## Media and consent

Media responses are limited to validated JPEG, PNG and WebP image objects up to 10 MiB. The service verifies website/tenant ownership, the published asset reference, current safety eligibility, private file metadata, exact object key and storage object size/type. It downloads the bounded object, rechecks current published revision and asset eligibility, then streams the bytes with no-store and nosniff headers. No signed storage URL or arbitrary file path is exposed.

Faculty photos are projected only for currently eligible, consent-confirmed profiles. The current safety projection excludes a photo asset if the associated published faculty selection is no longer eligible, even if that same marketing asset is also referenced by another section. Testimonial photo fields remain null in WEB-BE-06's published schema; student achievement photographs are not published. These restrictions are retained.

## Caching and security

Public data and media use `Cache-Control: no-store`; request limits are 120/min per IP for JSON and 60/min for media, using the existing in-process limiter. There is no Redis, CDN, signed public bucket, or shared response cache. The future Next.js frontend must not cache route or page output across slugs and must account for current invalidation rules. Public resolution remains the earlier, static `/v1/public/websites/resolve` route and is not captured by `/:slug`.

## Out of scope and current schema limits

No new table is added. A service-only SQL function batches current eligibility IDs. The existing configuration schema has no explicit page title or website SEO defaults beyond deferred mode; no invented title/description fields are returned. Course SEO title/description are available through existing profile metadata. WEB-BE-09 owns public enquiry submission, WEB-BE-10 owns full SEO/page inventory, and existing provider/hosting work remains out of scope.
