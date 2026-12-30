# Public Subscription Plan Catalog API

The public catalog exposes the independent `trial` plan and approved `starter`, `growth`, and `professional` paid plans. Other active or historical plan identities remain available to authorized platform administration but are not offered publicly.

## `GET /v1/plans`

Unauthenticated and rate limited. Returns plans in `sort_order` order. The approved paid plans are ordered Starter, Growth, Professional; the independent trial retains its earlier order. Each plan contains its latest effective published version and configured entitlement projection. Draft, retired, inactive and archived plans or versions are not returned.

Optional query filters remain supported: `billing_interval` and `currency`. Interval filtering applies to paid public offers; the independent trial is excluded when either paid interval is requested. Asking for `billing_interval=monthly` returns `200` with an empty plan list.

## `GET /v1/plans/:planCode`

Returns the same public projection for one plan code. Returns the existing `404 PLAN_NOT_FOUND` contract when the plan has no currently effective published version. Unknown codes also return 404.

## Response fields

`plan_type` is `trial` or `paid`. `billing_interval` is `trial` for the independent trial, and `annual` for paid offers. The trial's database version retains the internal `annual` enum value for subscription compatibility; the public projection does not expose it as an annual paid subscription. `price` is a decimal string in the currency shown. `price_includes_gst` is `false` for the approved paid catalog: GST, where applicable, is added at checkout. The trial costs INR 0, lasts 30 days, and requires no payment method.

Example trial version projection:

```json
{
  "code": "trial",
  "name": "30-Day Free Trial",
  "versions": [{
    "version_number": 2,
    "plan_type": "trial",
    "billing_interval": "trial",
    "price": "0.00",
    "currency": "INR",
    "trial_days": 30
  }]
}
```

The published trial enables existing core feature and provider gates and configures existing institute, branch, student and employee limits. Its SMS and WhatsApp included allowances are zero. It intentionally omits `communication.email.monthly_allowance`: the approved 100-recipient trial-wide allowance and accounting support remain in SUB-BE-11. Other approved resource quotas without existing entitlement definitions are not represented or enforced by SUB-BE-03.

The current trial v2 and paid annual v1 versions all enable the same 15 existing Boolean entitlements: `academic.enabled`, `fees.enabled`, `student_portal.enabled`, `website.enabled`, `website.custom_domain`; `communication.email.enabled`, `communication.email.institute_provider`, `communication.email.managed_provider`; the corresponding three `communication.sms.*` keys; the corresponding three `communication.whatsapp.*` keys; and `communication.prepaid_credits.enabled`. Boolean entitlements are owner-scoped. This describes subscription feature access only; account roles and permissions, provider readiness, consent, policy, included allowance and funded credit balance remain separate checks.

Published means the catalog offer is public. It does not mean checkout, payment processing, SaaS invoicing, all quota enforcement, or external communication delivery is production ready. No customer-facing purchase endpoint is implemented.
