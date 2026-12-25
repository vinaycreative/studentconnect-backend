# WEB-BE-04 — Website Media Management

Routes are institute-authenticated under `/v1/institutes/:instituteId/website`. Website media uses `website-media-private`, a private Supabase Storage bucket. Browser tokens cannot read or write this bucket directly. The server generates object keys and uses service credentials internally.

## Upload

`POST /assets` accepts raw bytes as `application/octet-stream` with headers:

- `x-file-name`: display filename, 1–200 characters; path separators and control characters are rejected.
- `x-file-mime-type`: `image/jpeg`, `image/png` or `image/webp`, matching the extension and decoded image.
- `x-website-asset-type`: one of `logo`, `favicon`, `hero`, `section_image`, `course_cover`, `faculty_photo`, `branch_cover`, `social_share`, `marketing`.
- `x-website-alt-text`: optional description up to 300 characters.

Example:

```http
POST /v1/institutes/{instituteId}/website/assets
Authorization: Bearer {institute-token}
Content-Type: application/octet-stream
x-file-name: campus-hero.webp
x-file-mime-type: image/webp
x-website-asset-type: hero
x-website-alt-text: Students entering the main campus

{image bytes}
```

The server decodes and re-encodes the image using `sharp`, applies EXIF orientation, strips metadata, and returns the asset and resulting width/height. Inputs are limited to 10 MiB, 8192 pixels on either axis, and 40 megapixels. Output is limited to 4096 pixels on either axis and 10 MiB. Only JPEG, PNG and WebP are accepted; SVG, PDF, video, HTML, corrupt and spoofed files are rejected. No subscription-specific quota is imposed.

## List and update

- `GET /assets?asset_type=&status=available|revoked&limit=50&offset=0` lists this website's assets. Defaults to available assets. It returns file name, MIME type, size, alt text, classification, status, timestamps and usage flags. It does not return storage keys or credentials.
- `PATCH /assets/:assetId` accepts `{ "alt_text": "Main campus entrance" }` or `{ "asset_type": "marketing" }`. The website-locked metadata RPC serializes changes with configuration writes and increments draft revision when metadata changes. Classification changes are rejected while referenced. Published asset alt text cannot be edited in place; upload a replacement and republish when publication management is available. Revoked assets cannot be restored.
- `GET /assets/:assetId/preview` returns an authenticated signed URL expiring in 60 seconds. A URL already issued can work until its expiry, even if the asset is revoked.

## Remove and revoke

- `DELETE /assets/:assetId` (or `?mode=remove`) requires website entitlement and rejects an asset referenced by draft/published configuration or a course, faculty or branch profile. It marks the asset revoked and increments the website draft revision.
- `DELETE /assets/:assetId?mode=revoke` is the authorized safety operation. It may revoke an asset while referenced and does not require an active website subscription. New preview URLs and new asset assignments are denied.

Both operations preserve the website asset and underlying private file metadata; neither deletes shared file data or storage objects. They increment draft revision when they first revoke an asset. Revoked content remains inaccessible through website media APIs. Incomplete pending/failed website uploads can be removed by `cleanupIncompleteWebsiteUploads`; cleanup only matches website-scoped storage keys, and no general object garbage collector is introduced.

## Configuration and profile references

`website_configuration` accepts website asset IDs for branding logo/favicon and hero/about section images. Course, faculty and branch profile PUT bodies accept asset IDs in `cover_asset_id`, `photo_asset_id` and `cover_asset_id`, respectively. Each reference must belong to the current institute and website, use a compatible classification, have an available asset and reference an available private `shared_files` row from the website bucket. Faculty photo use still requires explicit faculty approval; the asset itself does not grant consent.

Errors include `415 FILE_TYPE_NOT_ALLOWED`, `415 FILE_CONTENT_TYPE_MISMATCH`, `415 INVALID_IMAGE_CONTENT`, `413 FILE_SIZE_INVALID`, `413 IMAGE_DIMENSIONS_EXCEEDED`, `400 INVALID_WEBSITE_ASSET_REFERENCE`, `409 WEBSITE_ASSET_REFERENCED`, and `409 WEBSITE_ASSET_REVOKED`.

## Public delivery

WEB-BE-08 enables `GET /v1/public/websites/:slug/assets/:assetId` for eligible published assets. The route verifies current website availability and published references, asset/file ownership and status, consent-sensitive profile eligibility, storage metadata and object availability; it downloads only bounded supported images from the private website bucket and rechecks revision and eligibility before sending bytes. Responses are no-store with nosniff and inline content headers. Draft-only, unreferenced, revoked, cross-tenant, academic and currently ineligible consent-sensitive assets fail closed. See [`public-websites.md`](public-websites.md#controlled-media).
