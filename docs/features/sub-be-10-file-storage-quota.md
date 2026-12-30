# SUB-BE-10 — File Storage Quota Management

- **Status:** Implemented; local migration and focused integration verification passed
- **Branch:** `feat/sub-be-10-file-storage-quota-management`
- **Policy authority:** [Approved subscription specification](sub-be-01-approved-subscription-specification.md)
- **Migration:** `supabase/migrations/20261230160000_sub_be_10_file_storage_quota.sql` (applied locally without reset)

## Approved storage limits

Authoritative internal unit is integer bytes (`bigint` in PostgreSQL, `number` in TypeScript — safe up to ~9 PB). Decimal GB convention: `1 GB = 1,000,000,000 bytes`.

| Plan | Storage limit (GB) | Entitlement value (`storage.bytes.limit`) |
|---|---:|---:|
| Independent 30-Day Trial | 5 GB | `5,000,000,000` |
| Starter | 50 GB | `50,000,000,000` |
| Growth | 100 GB | `100,000,000,000` |
| Professional | 200 GB | `200,000,000,000` |

## Storage architecture assessment

- **Single authoritative metadata table:** `public.shared_files` (`size_bytes bigint >= 0`, `uq_shared_files_storage (storage_provider, storage_key)`, `status IN ('pending', 'available', 'failed', 'deleted')`).
- **Private Supabase Storage buckets:**
  - `academic-private-files` (academic materials, assignment attachments, student submissions, announcement attachments, email/WhatsApp media).
  - `website-media-private` (website logos, favicons, hero/section images, course covers, faculty photos, branch covers, social share images).
- **Upload model:** Both `uploadAcademicFile` and `uploadWebsiteImage` are **server-mediated** (no direct client-to-storage signed upload URLs exist). Each validates MIME type, magic bytes, and per-file max size (`20 MiB` academic, `10 MiB` website), inserts a `status = 'pending'` row in `public.shared_files` *before* calling `storage.upload(..., { upsert: false })`, verifies stored size/contentType/checksum against the provider, and then transitions `status -> 'available'`.

## Authoritative accounting & reservation mechanism

- **`SUM(size_bytes)::bigint`** across all rows in `public.shared_files` where `institute_id = $1 AND status IN ('pending', 'available')`.
- `pending` rows act as atomic **in-flight upload reservations** without holding database locks during network I/O.
- `failed` and `deleted` rows are excluded (capacity released immediately after failed upload cleanup or confirmed deletion).
- `uq_shared_files_storage (storage_provider, storage_key)` prevents double-counting the same physical object; multiple domain references pointing to the same `file_id` consume capacity once.
- Files without an `institute_id` (platform-owned) and external URLs do not consume institute storage.
- Supporting partial covering index: `idx_shared_files_institute_active_storage`.

## Enforcement, concurrency & error contracts

- **`private.enforce_shared_file_storage_limit()`** (`BEFORE INSERT OR UPDATE OF size_bytes, status, institute_id ON public.shared_files`) calculates the byte delta (`v_delta`) and calls `private.lock_and_assert_institute_limit(new.institute_id, 'storage.bytes.limit', v_delta)`.
  - `pending -> available` with unchanged `size_bytes` skips the quota check (already reserved).
  - `size_bytes` reductions and transitions to `failed`/`deleted` skip the quota check.
  - Concurrent `pending` inserts serialize cleanly on `public.institutes FOR UPDATE`.
- `academic-files.service.ts` and `website-assets.service.ts` map `ENTITLEMENT_LIMIT_EXCEEDED` (403), `ENTITLEMENT_DISABLED` (403), and `SUBSCRIPTION_REQUIRED` (403) separately from per-file size limits (`413 FILE_SIZE_INVALID`) and unsupported MIME types (`415 FILE_TYPE_NOT_ALLOWED`).

## Usage API integration

- `GET /v1/institutes/:instituteId/usage` reads `private.build_institute_entitlement_snapshot` (`SUM(size_bytes)` in DB).
- `GET /v1/subscriptions/usage` calls `service_role`-only RPC `public.service_get_institute_storage_bytes(uuid[])` for DB-side aggregation without loading file rows into application memory.
- Existing over-quota files are never automatically deleted or revoked; counts remain visible with `remaining: 0` and `exceeded: true`.

## Operational notes & limitations

- Because uploads are server-mediated with `upsert: false`, clients cannot bypass backend quota checks or upload arbitrary oversized files directly to Supabase Storage.
- Temporary physical objects may exist briefly only during a failed `storage.upload` before the existing `storage.remove` cleanup runs (or if `remove` transiently fails, covered by existing cleanup helpers).
- No destructive cleanup or production storage reconciliation was performed.
