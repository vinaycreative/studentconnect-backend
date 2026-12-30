# Public Subscription Plan Catalog API

The public catalog exposes only the independent `trial` plan and the approved `starter`, `growth`, and `professional` plans, when active and backed by a currently effective published annual version. Other active or historical plan identities remain available to authorized platform administration but are not offered through the public catalog. Monthly versions remain supported for internal administration and historical compatibility, but are excluded from public responses. The catalog includes the independent `trial` plan so onboarding consumers can continue to identify it separately from paid plans.

## `GET /v1/plans`

Unauthenticated and rate limited. Returns plans in `sort_order` order. The approved paid plans are ordered Starter, Growth, Professional; the existing trial retains its earlier order. Each plan contains the latest effective published annual version and its configured entitlement projection. Draft, retired, inactive and archived plans or versions are not returned.

Optional query filters remain supported: `billing_interval` and `currency`. Asking for `billing_interval=monthly` returns `200` with an empty plan list.

## `GET /v1/plans/:planCode`

Returns the same public projection for one plan code. Returns the existing `404 PLAN_NOT_FOUND` contract when the plan has no currently effective published annual version. Unknown codes also return 404.

## Response fields

`price` is a decimal string in the currency shown. `price_includes_gst` is `false` for the approved catalog: GST, where applicable, is added at checkout. The field is additive; existing fields and their meanings are unchanged. `trial_days` distinguishes the existing independent 14-day trial from paid plans (`trial_days: 0`). SUB-BE-02 does not modify trial duration or entitlements.

Example paid version projection (Starter):

```json
{
  "code": "starter",
  "name": "Starter",
  "versions": [{
    "version_number": 1,
    "billing_interval": "annual",
    "price": "14999.00",
    "currency": "INR",
    "price_includes_gst": false,
    "trial_days": 0,
    "entitlements": [
      { "feature_key": "institutes.limit", "feature_name": "Institute Limit", "feature_type": "limit", "entitlement_scope": "owner", "unit": "institutes", "is_enabled": true, "limit_value": 1 },
      { "feature_key": "communication.email.monthly_allowance", "feature_name": "Included monthly email units", "feature_type": "limit", "entitlement_scope": "institute", "unit": "email_recipient", "is_enabled": true, "limit_value": 500 }
    ]
  }]
}
```

The example omits entitlement rows for brevity; the API returns the configured feature and quota rows. Current published plans include the four existing supported resource limits, core feature gates, communication channel/provider gates, and communication allowance entitlements. Other approved quotas without existing entitlement definitions are not represented or enforced by this task.

Published means the catalog offer is public. It does not mean checkout, payment processing, SaaS invoicing, all quota enforcement, or external communication delivery is production ready. No customer-facing purchase endpoint is implemented by SUB-BE-02.
