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
    "seo": { "mode": "deferred" }
  }
}
```

The Home page default created by the server contains all ten supported sections; the abbreviated section arrays above are valid because sections can be removed from a draft. A valid save conditionally updates the row where `draft_revision` equals `expected_revision`, increments the revision once (including identical submissions) and returns the stored configuration. Stale writes return `409 WEBSITE_DRAFT_REVISION_CONFLICT`. Requests are limited to 64 KB. Published configuration and lifecycle fields are never written by this endpoint.

Schema v2 contains `branding`, `appearance`, `header`, `navigation`, `pages`, `testimonials`, `footer`, `contact`, `lead_generation`, `privacy` and `seo`. Colors are six digit hex; fonts are `modern-sans`, `classic-serif` or `geometric-sans`; appearance options are `clean`, `warm` or `bold`. Page and section types are code managed. Arbitrary external navigation, assets, HTML/CSS/JS and non-empty cross-module profile references are rejected/deferred until their owning tasks provide validation.

## WEB-BE-03 profile selections

WEB-BE-03 profile selections reference `website_courses.id`, `website_faculty.id` and `website_branches.id`. Each reference must belong to the current website and be visible; faculty references also require current consent. See [`website-content-profiles.md`](website-content-profiles.md) for profile management APIs.

## WEB-BE-04 media references

WEB-BE-04 enables owned website asset IDs in branding, hero/about sections and course/faculty/branch profiles. Asset management and authenticated previews are documented in [`website-media.md`](website-media.md). Anonymous media delivery remains disabled until publication and public rendering provide context.
