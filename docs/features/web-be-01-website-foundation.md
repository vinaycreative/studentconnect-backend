# WEB-BE-01 — Website Foundation, Identity & Lifecycle

**Status:** Implemented locally. **Module:** `src/modules/websites/`.

The task adds one on-demand website identity per institute, independent of `institutes.slug`. Initialization creates a `draft` with revision 1 and a validated minimal JSON configuration (`schema_version: 1`, template `modern`, institute name, branding and public institute contact defaults). It does not publish or expose the draft configuration in overview responses.

The website slug is lowercase, 3–63 characters, globally unique and excludes reserved platform labels. It can be changed before first publication. A PostgreSQL trigger prevents changing it or clearing `first_published_at` after publication. Suggested slugs derive from institute name, adding a numeric suffix when occupied. Database uniqueness is authoritative during races.

Operations use institute authentication/context, `website.read` or `website.manage`, and `website.enabled` with existing subscription middleware for writes. Inactive/suspended institutes cannot initialize or change identity. Existing website records are preserved when subscriptions expire. Overview remains available to members with read permission.

Overview includes current entitlement, effective availability and permitted actions, without exposing configuration. See [`docs/api/websites.md`](../api/websites.md) for the four API contracts. Domain registration, publish/unpublish, configuration editing, public content, media and SEO remain deferred to later website tasks.
