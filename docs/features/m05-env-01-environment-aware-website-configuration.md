# M05-ENV-01 — Environment-Aware Website Configuration

## Scope

Keep local testing, preview links, and CRM website actions aligned with backend-owned website URL configuration while preserving production HTTPS behavior.

## Backend contract

The overview and domain summaries expose `default_domain_suffix` and `default_website_url`; domain summaries and primary-domain mutation responses expose `effective_primary_url`. These values are computed from `WEBSITE_BASE_DOMAIN`, `WEBSITE_PROTOCOL`, and optional `WEBSITE_PORT`.

For local development, configure `WEBSITE_BASE_DOMAIN=localhost`, `WEBSITE_PROTOCOL=http`, and `WEBSITE_PORT=3002`. Default website URLs then use `http://{slug}.localhost:3002`. Only one valid, non-reserved slug label is accepted. Production requires HTTPS, a public base domain, and no website port. Vercel configuration is only needed for custom-domain operations.

## Frontend behavior

The CRM reads the suffix and URLs from the API for slug guidance and visit/copy actions. The public website recognizes the one-label `.localhost` host only in development and emits noindex metadata for local hosts. Preview configuration remains tied to the local website origin and CRM origin.

## Verification

Backend typecheck, lint, and production build pass. Website typecheck, lint, tests, and production build pass. CRM typecheck and production build pass; its repository has no test script. Full backend suite result is recorded after completion. Local Supabase was not reset.
