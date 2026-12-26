# COM-BE-16 — Communication Pricing & Entitlements

- **Status:** Complete
- **Branch:** `feat/com-be-16-pricing-entitlements`

## Goal & scope

Reuse platform subscription plan versions and overrides for communication capabilities, provide exact versioned managed-provider prices, and return side-effect-free cost estimates. Monthly allowance limits can be configured through the existing plan entitlement APIs, but allowance usage and balances belong to COM-BE-17. No plan entitlement values or selling prices are seeded; commercial defaults in DEC-2026-060 remain subject to product confirmation.

Out of scope: allowance usage, credit accounting, reservation/settlement, payment integration, live external dispatch, production prices and frontend work.

## Contracts

- Features: `communication.{email,sms,whatsapp}.enabled`, `.managed_provider`, `.institute_provider`, `.monthly_allowance`, plus `communication.prepaid_credits.enabled`. Existing platform feature/plan version/override management remains authoritative.
- Entitlements: resolve the institute's effective subscription through `subscriptionsService.resolveEffectiveForInstitute`; return configured allowance limits while always marking remaining allowance unavailable. Provider ownership must be enabled independently per channel.
- Pricing: `communication_prices` versions channel, provider, ownership, destination scope (`GLOBAL` or ISO alpha-2), category, billable unit and INR selling price. Provider cost is stored separately in its own currency, only for managed accounts. Values are exact integer micro-paise or micro-provider-currency units, bounded to JS safe integer range at API/DB boundaries. One INR is 100,000,000 micro-paise.
- Price lifecycle: nonoverlapping effective ranges; creating a future version closes the previous open range at its start. Historical records and delivery price snapshots are protected. Effective resolution prefers exact destination over `GLOBAL` and exact approved category.
- APIs: platform price list/get/create/activate/retire require `plans.manage`; institute entitlement and effective price reads require `communication.requests.read`; cost estimates use the existing authorized audience resolver and that same read permission.
- Estimates: email recipient, rendered SMS segment, and WhatsApp approved-template-category units. In-app notifications are free. Institute-owned accounts identify institute billing responsibility without fabricating a StudentConnect price. Estimates perform no reservation, ledger write or dispatch; actual remaining balances are unavailable.
- Security: price table and RPCs are service-role restricted; platform actor identity is recorded. Institute responses omit provider cost. Audience estimation retains existing tenant and branch authorization.
- Execution: existing worker billing guard continues blocking real external dispatch. Simulated delivery remains available under the existing policy.

## Acceptance criteria & verification

| ID | Observable result | Test / evidence | Status |
| --- | --- | --- | --- |
| AC-01 | Communication features and price schema migrate locally | Migrations `20261227080000`–`20261227080004`; local feature/privilege catalog checks | Verified |
| AC-02 | Entitlements reuse subscription resolution and expose no fake balances | Existing platform subscription integration suite; resolver code review | Verified |
| AC-03 | Versioned effective pricing and exact gross estimates are available | 6 pricing unit tests; service-role local transaction tested two-version cutover and rollback | Verified |
| AC-04 | Institute APIs omit provider costs and preserve tenant/branch boundaries | API response projection and shared audience authorization review; communication integrations pass | Verified |
| AC-05 | External dispatch remains disabled and no financial side effects occur | Existing worker guard; communication request/delivery integrations pass | Verified |
| AC-06 | API/database/project documentation reflects implemented scope | API, database, architecture, state and changelog docs updated | Verified |

## Handoff

COM-BE-17 owns allowance period/usage records, balance calculation, credit ledger and reservation/settlement. Production prices, plan allowances, tax/refund/chargeback policy and live provider activation remain unresolved commercial/operational dependencies.
