# WEB-BE-07 — Domain Registry & Tenant Resolution

## Decision and scope

The website slug and configured `WEBSITE_BASE_DOMAIN` derive the default public hostname. `website_domains` stores only custom hostname requests. No default domain rows, provider adapters, DNS calls or SSL provisioning are introduced.

Custom hostname inputs pass through one validator. It applies IDNA conversion, lowercase ASCII normalization, trailing-dot removal, DNS label/length rules, IP and special-use rejection, and configured namespace boundary checks. `tldts` determines registrable domains using the public suffix list. A website may have one standalone custom hostname, or exactly the registrable root and matching `www` host.

Registration requires an active institute, initialized website, `website.manage`, `website.enabled` and `website.custom_domain`. It generates a 256-bit random URL-safe ownership challenge, enforces token uniqueness in the database, and leaves all verification timestamps unset in `pending_verification`. Requests are idempotent for a live same-website hostname. Cross-website conflicts return a generic unavailable response. The atomic RPC locks the website and enforces the connection limit.

Live hostnames are globally unique. Pending verification and pending DNS claims expire after 30 days when a new registration request targets that exact hostname. Expiration disconnects the stale row and reconnect creates a fresh challenge; claims are never automatically transferred. Disconnect clears challenge and verification, routing and SSL metadata; it retains a provider reference for future cleanup reconciliation. The partial index excludes disconnected rows.

Lifecycle values are `pending_verification`, `pending_dns`, `provisioning_ssl`, `active`, `error`, `disconnected`. Only trusted future provider integration can advance verification fields. The present API cannot set status, timestamps or provider identifiers. Active requires ownership, routing and HTTPS readiness.

The configured primary preference is one active custom domain or the derived default. Custom selection requires current custom-domain entitlement and all readiness fields. Entitlement loss or an unavailable selected custom domain falls back to the derived default without deleting preference. Disconnect clears selection. Website availability still requires the WEB-BE-06 publication and `website.enabled` checks. Domain changes do not modify slug or publication snapshots.

`GET /v1/public/websites/resolve?hostname=...` performs exact default-slug or active custom-host lookup. It uses no request host headers, returns no tenant ID, provider data or challenge, and sends one generic 404 for unknown/unavailable hosts. The only redirect target is the server-computed effective primary hostname; the rendering frontend will perform the redirect. Public lookups are rate-limited and uncached so disconnection, publication and entitlement changes take effect immediately.

Additional owned hostnames are configured with comma-separated `WEBSITE_RESERVED_DOMAINS`. `WEBSITE_BASE_DOMAIN` is always reserved. No CRM/Student Portal hostnames are guessed or hardcoded; operators must configure actual values.

## WEB-BE-11 dependencies

The future provider integration must authenticate callbacks, verify DNS ownership/routing and HTTPS, control transitions and timestamps, reconcile provider resources on disconnect/reclaim, and expose only sanitized connection errors. WEB-BE-07 does not claim any real domain has been verified or provisioned.
