# WEB-BE-12 — Final Backend Integration & Security Verification

## Executive result

The website backend is **ready for CRM frontend development with documented deployment dependencies**. The 50 implemented website endpoints have route-level authentication or public projections, and the local full suite passes. Production deployment readiness is **not established**: the public Next.js app, live Vercel project integration, wildcard routing and real DNS/HTTPS provisioning have not been deployed or tested. The user-established workflow keeps `dev` untouched; WEB-BE-01 through WEB-BE-11 are on `feat/websites`, which is the base for this verification branch.

## Verification matrix

| Area | Result | Evidence and remaining action |
| --- | --- | --- |
| WEB-BE-01 identity and hostname | PARTIAL | Initialization, derived host and exact resolution are covered by local integration; slug availability/immutability and initialization concurrency are not all exercised end to end in one test. No reserved slug conflict was found in local data. |
| WEB-BE-02 templates and configuration | PASS | Schema unit tests and local public-content integration cover supported configuration, validation, draft/public isolation and revisioned updates. |
| WEB-BE-03 course, faculty and branch profiles | PASS | Unit and local integration coverage includes ownership, visibility, marketing price projection, consent and public safety. |
| WEB-BE-04 media | PASS | Unit and local Supabase/Storage integration cover decoding, processing, private upload, references, preview and revocation. Cross-tenant media access returns 404. |
| WEB-BE-05 achievements, testimonials and marketing | PASS | Unit and local integration cover eligibility, consent event history, withdrawal and stale-draft restoration rejection. |
| WEB-BE-06 preview and publication | PASS | Local integration covers private preview, first publication, revision conflicts, snapshot preservation, revocation, republish and unpublish. |
| WEB-BE-07 domains and resolution | PARTIAL | Local integration covers default resolution, nested/reserved/root failure, limits, pending claims, disconnect cleanup state and reclaim protection. Full management HTTP lifecycle with mocked Vercel responses is not covered by a route integration test. |
| WEB-BE-08 public content | PASS | Local integration verifies published shell/pages/course/media, safe projections, no-store behavior, current eligibility and tenant media isolation. |
| WEB-BE-09 enquiry intake | PASS | Local integration covers website source/attribution, published selection validation, consent, duplicate handling and legacy lifecycle guards. |
| WEB-BE-10 SEO | PASS | Unit and public integration verify metadata fallback, current effective hostname, noindex sitemap behavior and revoked asset suppression. Actual Google indexing is not claimed. |
| WEB-BE-11 Vercel integration | PARTIAL | Deterministic client/TXT/IP tests pass; local domain RPC lifecycle is exercised. No live provider or route-level mocked provider lifecycle was run. Live DNS, project association and SSL remain deployment-dependent. |
| Database and migration | PASS / BLOCKED | Local catalog confirms six core website tables plus `website_content_revocations` and `website_testimonial_consent_events`; tenant tables have RLS and expected FK/unique/check constraints. Migration `20261223120022` is applied locally. A clean replay on a separate disposable DB was not available; no reset was run. |
| Authentication and tenant boundaries | PASS | Management routes use institute auth/context and permissions; public integration tests cover safe projections and cross-tenant asset rejection. Domain management scopes rows by the institute’s website. |
| Admission lifecycle | PASS | Local WEB-BE-09 integration now chains published website intake, CRM attribution, follow-up, admission conversion, enrollment retrieval and fee agreement linkage. No batch was selected in this scenario; existing admission tests separately cover batch assignment. No payment was submitted. |
| Performance and cache safety | PASS | Public JSON/media use no-store and bounded in-process rate limits; catalogue pagination is bounded. No distributed cache or production capacity claim is made. |
| Live deployment readiness | BLOCKED | Requires approved Vercel project/token, public Next.js deployment, authorized test domain, DNS control and actual certificate provisioning. No production DNS or provider resources were changed. |

## Confirmed defect and fix

**WEB-BE-12-DEF-01 — Medium — concurrent domain verification could commit stale provider evidence.** Verification requests within one ownership claim shared an operation UUID, so two concurrent provider reads could both pass the final compare-and-set and an older result could overwrite newer readiness. Each verification now rotates `provider_operation_id` when it claims the operation; previous results and failures can no longer update that generation. The local domain integration test now verifies a stale operation update affects no row and leaves the newer pending operation intact. Route changes are in `src/modules/websites/website-domains.routes.ts`; regression evidence is in `tests/web-be-07-domain-resolution.integration.test.ts`.

No other confirmed critical or high-severity in-scope defect was established during this verification. The route-level Vercel lifecycle coverage gap is recorded as partial evidence, not a claimed pass.

## Database verification

Actual website tables are `institute_websites`, `website_courses`, `website_faculty`, `website_branches`, `website_assets`, `website_domains`, `website_content_revocations`, and `website_testimonial_consent_events`. The six core entities use RLS. The local catalog shows primary/foreign keys, website/institute uniqueness, slug/profile uniqueness, domain hostname and primary partial unique indexes, lifecycle/check constraints and supporting indexes. Domain rows have service-managed access; public delivery uses explicit APIs and the service-only safety projection. Composite tenant ownership constraints protect website profiles and assets.

`institute_website_pages` and `institute_website_posts` were stale proposals in the database guide, not actual tables or migrations. The guide now marks them as unimplemented: fixed pages/sections live in validated configuration and publication snapshots, and blog management is outside this milestone. The database README inventory now matches the local catalog.

Migration application and catalog checks were read/write local only. No remote database was accessed. Clean migration replay would require a separate disposable local database; `supabase:reset` was not run because it destroys the current local database and was not separately approved.

## API and frontend handoff

The route inventory contains **50 endpoint handlers**: **42 authenticated management routes** and **8 public routes** (hostname resolution plus seven slug-addressed content routes). Existing API documents retain detailed method, path, permission, validation, response and error contracts. [`website-integration-handoff.md`](../api/website-integration-handoff.md) links the module contracts and consolidates CRM and Next.js responsibilities.

CRM uses existing operational course, professor, branch, achievement and enquiry APIs where specified, and website APIs for marketing profiles, configuration, media, publication, consent, SEO and custom domains. The future Next.js app resolves hostnames using the explicit resolver API, renders published backend projections, posts enquiries through the website intake API, and generates HTML metadata/`sitemap.xml`/`robots.txt` from approved API data. It must not access private database tables or cache around live eligibility and revocation checks.

## Automated verification

Commands and results:

- `npm test` — **84 files passed, 281 tests passed**, 85.56 seconds.
- Focused regression run (`web-be-06-publication`, `web-be-07-domain-resolution`, `web-be-08-public-content`, `web-be-09-public-enquiry`, `web-be-11-vercel-domain`) — **5 files, 10 tests passed** after the concurrency and admission-flow changes.
- `npm run typecheck`, `npm run lint`, and `npm run build` — all passed after code changes.
- Local migration application and database lint — WEB-BE-11 migration is applied; database lint exits successfully with pre-existing warnings outside website migrations.
- Live Vercel/DNS/HTTPS tests — not run; no real provider operation is claimed.

The suite uses local Supabase integration data and deterministic provider client fixtures. It does not substitute mocks for live Vercel, DNS, TLS, Google or production scale verification.

## Git and remaining work

WEB-BE-12 is based on `feat/websites` because the established website workflow leaves `dev` unchanged until the website aggregator is complete. The final task report records commit, push and aggregator status after verification. Production release still needs live deployment prerequisites; the next product phase can begin CRM website management frontend work against the documented backend contracts.
