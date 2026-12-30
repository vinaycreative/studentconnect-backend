# SUB-BE-14 — Institute Website Subscription Access Control

- **Status:** Implemented; backend unit verification (no DB migration required). End-to-end public suspension remains **PARTIAL** pending separate website frontend/CDN handling.
- **Branch:** `feat/sub-be-14-website-subscription-access`
- **Policy authority:** [Approved subscription specification](sub-be-01-approved-subscription-specification.md)

## Overview

Extends owner-level subscription `access_mode` (`full` | `read_only` | `denied`) from [SUB-BE-12](sub-be-12-subscription-expiration-readonly.md) to public institute websites, custom domain resolution, public enquiry intake, and CRM domain management. No DB migrations, no separate website subscriptions, no grace period, and no deletion of content, media, domain claims, or SEO metadata.

## Effective website availability

`deriveEffectiveWebsiteAvailability` (in `src/modules/websites/public-website.service.ts`) derives availability without mutating stored `institute_websites.status`:

| Condition | `publication_status` | `effective_availability` | `restriction_reason` | Public response |
|---|---|---|---|---|
| Published, institute active, subscription active, `website.enabled = true`, valid snapshot | `published` | `available` | `null` | HTTP `200` content |
| Published, institute active, subscription expired / ended-cancelled (`access_mode = 'read_only'`) | `published` | `suspended` | `SUBSCRIPTION_EXPIRED` | HTTP `503 WEBSITE_TEMPORARILY_UNAVAILABLE` |
| Published, institute active, unsubscribed (`denied`) | `published` | `unavailable` | `SUBSCRIPTION_REQUIRED` | HTTP `404 WEBSITE_NOT_FOUND` |
| Published, institute active, `website.enabled = false` | `published` | `unavailable` | `WEBSITE_ENTITLEMENT_DISABLED` | HTTP `404 WEBSITE_NOT_FOUND` |
| Published, institute inactive/suspended | `published` | `unavailable` | `INSTITUTE_UNAVAILABLE` | HTTP `404 WEBSITE_NOT_FOUND` |
| Draft / manually unpublished | `draft` / `unpublished` | `unpublished` | `WEBSITE_NOT_PUBLISHED` / `WEBSITE_UNPUBLISHED` | HTTP `404 WEBSITE_NOT_FOUND` |

Neutral public suspension message: `"This website is temporarily unavailable. Please check back later or contact the institute directly for assistance."`

## Public website endpoint coverage matrix

| Endpoint | Enforcement | Expired subscription behavior | Cache control |
|---|---|---|---|
| `GET /v1/public/websites/resolve?hostname=...` | `website_public_availability` + `access_mode` | `503 WEBSITE_TEMPORARILY_UNAVAILABLE` (both default subdomains & custom domains) | `no-store, max-age=0` |
| `GET /v1/public/websites/:slug` | `loadPublicWebsiteContext` | `503 WEBSITE_TEMPORARILY_UNAVAILABLE` | `no-store, max-age=0` |
| `GET /v1/public/websites/:slug/sitemap` | `loadPublicWebsiteContext` | `503 WEBSITE_TEMPORARILY_UNAVAILABLE` | `no-store, max-age=0` |
| `GET /v1/public/websites/:slug/pages/:page` | `loadPublicWebsiteContext` | `503 WEBSITE_TEMPORARILY_UNAVAILABLE` | `no-store, max-age=0` |
| `GET /v1/public/websites/:slug/courses` | `loadPublicWebsiteContext` | `503 WEBSITE_TEMPORARILY_UNAVAILABLE` | `no-store, max-age=0` |
| `GET /v1/public/websites/:slug/courses/:courseSlug` | `loadPublicWebsiteContext` | `503 WEBSITE_TEMPORARILY_UNAVAILABLE` | `no-store, max-age=0` |
| `GET /v1/public/websites/:slug/assets/:assetId` | `loadPublicWebsiteContext` | `503 WEBSITE_TEMPORARILY_UNAVAILABLE` | `no-store, max-age=0` |
| `POST /v1/public/websites/:slug/enquiries` | `loadPublicWebsiteContext` | `503 WEBSITE_TEMPORARILY_UNAVAILABLE` (no DB insert, no notification) | `no-store, max-age=0` |
| `POST /v1/public/website-previews/exchange`, `GET /current`, `GET /assets/:assetId` | `currentEligibility()` (`business_operations_enabled` + `website.enabled`) | `401` / `403 WEBSITE_PREVIEW_ACCESS_REVOKED` | `private, no-store, max-age=0` |

## CRM website management in read-only mode

- **Allowed reads:** `GET /`, `GET /slug-availability`, `GET /templates`, `GET /configuration`, `GET /domains`, `GET /domains/:domainId`, `GET /preview` (`requireReadOnlyOrActiveSubscription`).
- **Restricted mutations (`403 SUBSCRIPTION_READ_ONLY` when expired):** `POST /initialize`, `PATCH /slug`, `PUT /configuration`, `POST /publish`, `POST /domains`, `POST /domains/:domainId/verify`, `PUT /domains/primary`, `DELETE /domains/:domainId`, profile/asset/achievement/testimonial create/update/consent-grant routes, `POST /preview-sessions`.
- **Intentionally retained safety/take-down mutations:** `POST /unpublish`, `POST /revocations`, `DELETE /testimonials/:id/consent`, `DELETE /faculty/:id/consent`, and `DELETE /assets/:id` (safety revocation & consent withdrawal).

## Dependencies, limitations & unresolved decisions

1. **Frontend/CDN rendering:** Backend endpoints emit `Cache-Control: no-store, max-age=0` and `503 WEBSITE_TEMPORARILY_UNAVAILABLE`, but the separate public website frontend must render the temporary suspension page on HTTP 503 without serving stale ISR/static/CDN copies.
2. **Custom domain provider / DNS / TLS:** Domain claims, ownership verification, routing, and TLS records remain preserved on expiry. No DNS or Vercel API mutations are triggered on expiration. Restoration requires existing DNS/TLS readiness.
3. **Preview policy:** External preview sessions (`website-preview-sessions.routes.ts`) reject expired subscriptions (`business_operations_enabled = false`); private CRM `GET /preview` remains read-only via `requireReadOnlyOrActiveSubscription`. Confirm with product if this split is final.
4. **Media storage:** `GET /public/websites/:slug/assets/:assetId` rejects suspended websites with `503`. Previously issued short-lived signed Supabase Storage URLs remain valid until their TTL expires.
