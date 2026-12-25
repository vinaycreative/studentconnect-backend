# WEB-BE-04 — Website Media Management

**Status:** Complete on `feat/web-be-04-website-media-management`, based on `feat/websites`.

## Scope and decisions

- Reuse `shared_files` for file metadata and Supabase Storage for bytes. Existing `academic-private-files` is private and remains unchanged.
- Add a dedicated private `website-media-private` bucket and relational `website_assets` table. Server-generated keys are scoped under `{instituteId}/{websiteId}/{fileId}`.
- Use approved `sharp` dependency for decode, pixel limits, orientation normalization, re-encoding, and metadata stripping.
- Support JPEG, PNG and WebP; input/output <=10 MiB, dimensions <=8192 per axis and 40 megapixels, output <=4096 per axis.
- Normal remove rejects all draft, published and profile references; explicit revoke can suppress referenced media. Both are soft revocations. Private bytes and shared file metadata are retained because no safe available-file deletion lifecycle exists.
- No public URL or endpoint. A service-role-only eligibility function fails closed unless a matching published configuration exists; WEB-BE-06/08 own publication and delivery.
- Migrations `20261223120006`–`20261223120008` add the table/bucket, reference and public-eligibility boundary, and metadata/revocation serialization.

## Verification checkpoints

| Acceptance area | Evidence | Status |
| --- | --- | --- |
| Database and bucket boundary | Migrations `20261223120006`–`20261223120008`; local application; private bucket policy integration | Verified |
| Secure uploads and image safety | `sharp` unit tests and local Storage upload integration | Verified |
| Metadata, preview, references, removal/revocation | Website media routes and local integration tests | Verified |
| WEB-BE-01/02/03 regression | Full backend suite includes all website regressions | Verified |
| Full suite, lint, typecheck, build, docs | 76 files / 250 tests; typecheck, lint and build pass | Verified |

API details: [`docs/api/website-media.md`](../api/website-media.md).
