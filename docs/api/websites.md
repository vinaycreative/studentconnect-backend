# WEB-BE-01 — Website Foundation API

All endpoints require an authenticated institute member and use the institute context in the route. Website identity is independent of `institutes.slug`.

## Overview

`GET /v1/institutes/:instituteId/website` requires `website.read`. Returns `configured`, `website`, entitlement status, effective availability/reason and permitted actions. Before initialization, `website` is null. Configuration is not returned. This read remains available after subscription expiry when institute membership and permission remain valid.

## Initialize

`POST /v1/institutes/:instituteId/website/initialize` requires `website.manage`, an eligible active subscription and `website.enabled` entitlement. Optional JSON body: `{ "slug": "northside-academy" }`. Omitting slug derives one from the institute name and adds a numeric suffix on collision. Initialization is draft only and repeat calls return the existing website without replacing its configuration.

## Check slug

`GET /v1/institutes/:instituteId/website/slug-availability?slug=northside-academy` requires `website.read`. Returns `{ data: { valid, available } }`. Invalid/reserved values return false values; unavailable slugs reveal no owner identity.

## Change slug

`PATCH /v1/institutes/:instituteId/website/slug` requires `website.manage`, an eligible active subscription and `website.enabled`. Body: `{ "slug": "northside-academy" }`. A published website cannot change slug, including after unpublishing.

Common errors include `VALIDATION_ERROR` (400), `WEBSITE_NOT_CONFIGURED` (404), `WEBSITE_SLUG_TAKEN` (409), `WEBSITE_SLUG_LOCKED` (409), `SUBSCRIPTION_REQUIRED` (403) and `ENTITLEMENT_DISABLED` (403). Publish, content editing, preview, domains, media and SEO are deferred.
