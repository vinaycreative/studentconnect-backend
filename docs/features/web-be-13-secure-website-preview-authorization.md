# WEB-BE-13 — Secure Website Preview Authorization & Asset Access

- **Status:** Complete
- **Branch:** `feat/web-be-13-secure-preview-authorization`
- **Base / merge target:** `feat/websites`

## Goal and scope

Provide the website renderer a restricted, short-lived way to view a saved CRM draft without exposing CRM credentials or private storage URLs. Reuse the existing website snapshot composer. Existing CRM preview and published public website contracts remain unchanged.

## Contract

- Authenticated ticket issue: `POST /v1/institutes/:instituteId/website/preview-sessions`, requiring website read, preview and content read permissions, active subscription, website entitlement, and the expected current draft revision.
- Ticket lifetime: 120 seconds; opaque 256-bit CSPRNG value, SHA-256 hash stored, one atomic exchange.
- Exchange: `POST /v1/public/website-previews/exchange`; current authorization and eligibility are checked again. Returns one 256-bit preview credential with fixed 10-minute lifetime. Raw credential is not persisted.
- Snapshot: `GET /v1/public/website-previews/current`; bearer credential only, latest saved draft, actual revision, no signed URLs.
- Asset stream: `GET /v1/public/website-previews/assets/:assetId`; requires a live snapshot reference and a currently eligible private website image.
- Revoke: `DELETE /v1/institutes/:instituteId/website/preview-sessions/:sessionId`, limited to the issuing member's own preview session.
- The originating CRM authentication session, member, current roles/permissions, institute status and subscription/website entitlement are rechecked for every snapshot and asset request.
- `WEBSITE_PREVIEW_ORIGIN` is server-configured and validated as an origin; production requires HTTPS. Redirect origins are not client-controlled.
- The website app owns the HttpOnly cookie. Use `Secure` in production, `SameSite=None; Partitioned` where iframe cookie support exists, host-only scope, `/preview` path and 600-second max age. Use a first-party top-level fallback where partitioned cookies are unavailable.

## Storage

Migration `20261223120023_web_be_13_secure_website_preview_authorization.sql` adds only `website_preview_sessions`. Tenant-aware website/member FKs, unique ticket and credential hashes, expiration indexes and a service-role-only atomic ticket-consumption RPC are defined. RLS is enabled and direct anon/authenticated access is revoked. Expired/revoked rows older than one day are cleaned opportunistically during ticket issue; access is denied immediately by expiry/revocation checks.

## Verification

- Local migration applied with `supabase migration up --local` (no database reset and no remote operation).
- `tests/web-be-13-preview-authorization.integration.test.ts` verifies stale revision rejection, ticket hashing, concurrent one-use exchange, replay rejection, latest saved draft, no signed URLs, CRM credential isolation, explicit revocation and original CRM-session revocation.
- Remaining full-suite, lint, build and database lint results are recorded in the completion report and `STATE.md`.
