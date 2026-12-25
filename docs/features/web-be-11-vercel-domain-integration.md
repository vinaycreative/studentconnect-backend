# WEB-BE-11 — Vercel Custom Domain Integration

**Status:** Implemented on `feat/web-be-11-vercel-domain-integration`, based on `feat/websites`.

## Approved hosting and default hostname

One shared production Vercel project serves the future public Next.js application. The production institute hostname is `{website_slug}.studentconnect.com`; `WEBSITE_BASE_DOMAIN` remains environment configurable. The earlier `{slug}.web.studentconnect.com` format is superseded for newly generated and resolved default hosts. Website slugs and published content are not changed. Existing nested-host deployments, if any, need a redirect/cutover plan before the new base is deployed. The public DNS check observed no A response for `alpha.web.studentconnect.com`; it does not establish whether any saved/published site relies on it.

The project must receive `*.studentconnect.com` and have wildcard DNS and certificate validation configured. Vercel supports wildcard routing when the project/domain and DNS delegation permit certificate DNS challenges. Explicit root, `www`, CRM, Student Portal, API, email and other service records must remain independently routed. No DNS records or nameservers are modified here. Default hostnames are resolved locally and never added to `website_domains` or Vercel individually.

Reserved first-level slugs: `www`, `api`, `crm`, `student`, `admin`, `app`, `auth`, `mail`, `support`, `web`, `status`, `staging`, `dev`, `assets`, `cdn`, `preview`. Root and any hostname at/below `WEBSITE_BASE_DOMAIN` or `WEBSITE_RESERVED_DOMAINS` cannot be registered as institute custom domains. Local database check found no `institute_websites.slug` matching those reserved names. No hosted database was queried.

## Provider and environment

The small Vercel client calls the fixed `https://api.vercel.com` origin with a server-only bearer token and configured `VERCEL_TEAM_ID` and `VERCEL_WEBSITE_PROJECT_ID`. It uses strict project scope, an eight-second timeout, validated response schemas, and sanitized stable errors. A 409 is reconciled with a project-domain GET before adoption; adoption requires the configured project ID to match. Mutations are not blindly retried. The next explicit verify checks current provider state first. `Retry-After` from a provider 429 is captured and forwarded. The application rate limits registration per institute and verification per institute and per local process/team key. The process-level cap is not distributed across multiple backend replicas; Vercel remains the final rate-limit authority, and its API publishes limit/reset headers and retry timing.

Variables are optional and server-only:

```env
WEBSITE_BASE_DOMAIN=studentconnect.com
WEBSITE_RESERVED_DOMAINS=crm.studentconnect.com,student.studentconnect.com,api.studentconnect.com
VERCEL_API_TOKEN=
VERCEL_TEAM_ID=
VERCEL_WEBSITE_PROJECT_ID=
```

Missing provider credentials do not affect non-domain APIs or default hostname resolution. Custom-domain management returns `WEBSITE_DOMAIN_INTEGRATION_UNAVAILABLE`. Set secrets in the deployment secret store; use a Vercel token limited to the website project/team and required domain permissions; rotate via Vercel and the secret store. `.env.example` contains placeholders only.

## Ownership and lifecycle

`POST /website/domains` validates auth, website management permission, institute status, `website.enabled`, `website.custom_domain`, hostname, reserved namespaces, and existing root/www limits. It creates/reuses the local claim and returns a fresh connection token with an absolute StudentConnect challenge:

```json
{
  "type": "TXT",
  "name": "_studentconnect-verification.www.example.org",
  "value": "<random server-generated token>",
  "purpose": "studentconnect_ownership",
  "name_format": "absolute"
}
```

Vercel registration waits until DNS resolution finds the exact StudentConnect TXT value, joined across split TXT character strings. This ordering avoids reserving third-party domains on the shared Vercel project before tenant control is proven. A `www` pair member has its own challenge.

`POST /website/domains/:domainId/verify` is repeatable and rate limited. After StudentConnect ownership proof, it marks a provider operation pending, reads the project-domain endpoint, then adds only if absent. Provider verification challenges come only from Vercel responses. TXT challenges are checked against authoritative DNS and the official project verification operation is called only when values match. The client then re-reads provider state and checks exact hostname/project association.

Status progression follows the existing identifiers:

| Status | Meaning |
| --- | --- |
| `pending_verification` | StudentConnect or Vercel ownership proof remains incomplete |
| `pending_dns` | Provider ownership is established but routing evidence is incomplete |
| `provisioning_ssl` | Provider association and routing are valid, HTTPS probe is not ready |
| `active` | Ownership, configured project, routing, and TLS readiness all passed |
| `error` | Provider/API failure; later explicit verification reconciles current state |
| `disconnected` | Local serving is disabled; cleanup may still be pending |

Only the server writes these states and timestamps. The existing atomic primary selection RPC still only accepts active, fully verified domains; verification never changes primary preference or publishes website content.

## DNS and HTTPS evidence

DNS instructions are returned from Vercel’s domain configuration response. The highest-ranked recommended A and CNAME values are provided with record type, relative DNS-zone name, value and purpose. Provider TXT verification values are preserved exactly as returned and shown with absolute names. The StudentConnect TXT owner is also absolute. No generic Vercel IP or CNAME is invented, and unrelated records are not changed.

Routing requires provider `verified=true`, matching configured project ID, `misconfigured=false`, and `configuredBy` equal to provider `A` or `CNAME`. Vercel `http` proxy status is not enough to prove direct project routing. HTTPS readiness then makes a bounded HEAD request without following redirects or reading response content. DNS is resolved once, a public IPv4/IPv6 address is selected and pinned, private/loopback/link-local/reserved IPv4 and non-global IPv6 destinations are rejected, and Node validates the TLS certificate for the requested hostname. A TLS result alone never establishes project ownership.

No backend scheduled reconciliation exists. Listings report stored last-known state without provider calls. External DNS/provider changes are discovered on explicit verify; no automatic freshness expiry is imposed. A future scheduler/webhook could improve detection, but is not introduced here.

## Provider cleanup and concurrency

`website_domains` remains the registry. WEB-BE-11 adds provider verification/DNS JSON arrays, provider verification time, a per-claim operation UUID, pending-operation and cleanup flags. No provider identity table or operation-history table is added. The provider reference stores Vercel’s project-domain hostname (`name`), not a fabricated ID.

Disconnect first marks the row locally disconnected, clears primary and readiness evidence, and stops public serving. The hostname stays reserved while Vercel removal is pending. Provider removal is project-scoped and removes only the exact project-domain hostname; it does not delete the Vercel account domain or touch DNS. Failure preserves cleanup state for a retry. Reconnection creates a new StudentConnect challenge and operation UUID only after cleanup is complete. Conditional operation-ID updates prevent stale verification responses from activating a newer claim.

Entitlement loss preserves provider and verification information but effective hostname resolution falls back to the default. Restoration does not activate pending/disconnected domains. Unpublished/suspended/ineligible websites remain unavailable regardless of domain readiness. Canonicals and sitemap continue using WEB-BE-10’s dynamic effective-primary resolver without republication.

## APIs

Existing routes remain under `/v1/institutes/:instituteId/website`:

```http
GET    /domains
POST   /domains
GET    /domains/:domainId
POST   /domains/:domainId/verify
PUT    /domains/primary
DELETE /domains/:domainId
```

List/detail expose stored state (`status_is_last_known: true`), ownership/provider/routing/HTTPS booleans, sanitized errors, last check, instructions, and permitted actions. They do not call Vercel. Verify returns the same safe status projection after a fresh check. The provider project ID, operation UUID, raw provider responses, and token are never included. The StudentConnect challenge token is returned only to authorized users for that domain’s setup.

Delete returns `status: disconnected` immediately. If Vercel cleanup cannot complete, `cleanup_pending: true` and a stable error code are included; the same delete route retries cleanup. Other institutes cannot see or delete the row.

`GET /v1/public/websites/resolve?hostname=alpha.studentconnect.com` uses exact one-label slug resolution for the default base and exact fully-ready custom-domain lookup. Reserved/unknown/nested/unavailable hosts fail closed. No Vercel API call occurs during public resolution. Host/forwarded headers remain untrusted. Current subscription entitlement and WEB-BE-06 availability still apply.

## Deployment and live verification

Before a production hostname cutover, operators need a deployed shared public website Vercel project, a least-privileged team/project token, the project/team IDs, wildcard domain attachment, DNS routing and wildcard certificate challenge access. Vercel nameservers or delegated certificate validation may be needed for wildcard TLS. Explicit service records must be inventoried and preserved. Live provider, DNS and HTTPS verification requires approved non-customer test infrastructure; this feature’s deterministic mocks and public DNS lookups do not claim live domain activation or SSL readiness.

Vercel references:

- [Add a domain to a project](https://vercel.com/docs/rest-api/projects/add-a-domain-to-a-project)
- [Get a project domain](https://vercel.com/docs/rest-api/projects/get-a-project-domain)
- [Verify a project domain](https://vercel.com/docs/rest-api/projects/verify-project-domain)
- [Get a domain’s configuration](https://vercel.com/docs/rest-api/domains/get-a-domain-s-configuration)
- [Remove a domain from a project](https://vercel.com/docs/rest-api/projects/remove-a-domain-from-a-project)
- [Working with domains](https://vercel.com/docs/domains/working-with-domains)
- [Vercel multi-tenant platforms](https://vercel.com/docs/platforms/multi-tenant-platforms)
- [Vercel REST API rate limits](https://vercel.com/docs/limits)
