# WEB-BE-02 — Website Configuration, Templates, Pages & Sections

**Status:** Implemented locally on `feat/web-be-02-website-configuration`, based on `feat/websites`.

The website module now exposes one code-managed `modern` registry and a strict schema-version 2 JSONB draft contract. No database tables or migrations were added. Institute branding is read only for defaults; website edits do not update institute records.

Supported pages are Home, About, Courses, dynamic Course Details, Faculty, Achievements and Contact. Home is required. Each page accepts only its registered section types, with no duplicate type on a page. The ten approved section types are available on Home. Section arrays preserve order. Navigation contains only predefined standalone page identifiers; a visible item must point to an enabled page. Dynamic Course Details cannot be in navigation.

Appearance accepts six-digit hex colors, fonts `modern-sans`, `classic-serif`, `geometric-sans`, and options `clean`, `warm`, `bold`. Layouts, header/footer choices, section fields, text lengths, array limits, social URL schemes and request size are validated. Arbitrary code, HTML, CSS, remote fonts, external navigation and unverified non-empty course/faculty/achievement/branch references are rejected. Asset references remain null until WEB-BE-04 can validate ownership. Testimonial content and SEO/publication-sensitive settings are reserved and cannot be edited here.

Initialization now creates complete defaults. Older WEB-BE-01 minimal drafts are normalized in memory when read; supported prior name, institute colors and contact values are retained. Reads do not persist an upgrade or increment the revision. The next accepted full-document save stores schema version 2.

`PUT /configuration` uses expected-revision compare-and-swap. Each accepted save increments the revision, including identical submissions; stale requests receive a conflict. Updates target only `draft_config`, `draft_revision`, `updated_by` and trigger-maintained `updated_at`. Published configuration, publication history, status and slug are not updated.

See [`docs/api/websites.md`](../api/websites.md) for endpoints and a configuration example. Integration tests for real concurrent updates remain an important verification gap; the atomic database conditional update is implemented, but current WEB-BE-02 tests exercise schema behavior rather than concurrent Supabase requests.
