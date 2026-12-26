# Platform Communication Administration API

COM-BE-23 adds platform inspection and a narrowly scoped financial adjustment operation. All routes require platform authentication. `communication.platform.read` grants read access; `communication.credits.adjust` grants only credit adjustment access. Existing provider, sender, template and pricing write routes retain their existing management permissions. Finance has read and adjustment access; the super admin role receives both permissions.

## Overview and institute inspection

| Method and path | Contract |
| --- | --- |
| `GET /v1/platform/communication/overview` | Optional ISO `from` and `to`; defaults to a 30-day interval and is bounded to 366 days. Returns logical requests/deliveries, status/channel/provider/ownership counts, active institutes with non-simulated deliveries, allowance consumption, settled prepaid micro-paise, funded purchases and outstanding reconciliation counts. |
| `GET /v1/platform/communication/requests` | Paged request metadata; optional institute, status, channel and creation interval filters. |
| `GET /v1/platform/communication/usage` | Paged production usage periods; optional institute, channel and period-start interval filters. Includes derived remaining allowance where a finite limit exists. |
| `GET /v1/platform/communication/institutes/:instituteId/providers` | Paged institute-owned provider metadata using the safe provider projection. |
| `GET /v1/platform/communication/institutes/:instituteId/providers/:providerConfigId` | Safe metadata for one provider configuration belonging to that institute. Credentials and encrypted envelopes are excluded. |
| `GET /v1/platform/communication/institutes/:instituteId/credits/balance` | Ledger-derived available/reserved balance from the existing accounting service. |
| `GET /v1/platform/communication/institutes/:instituteId/credits/ledger` | Paged immutable ledger history with optional type and date filters. Exact monetary values are decimal strings. |

Overview success rate counts `delivered` as the numerator and `provider_accepted + delivered + failed + uncertain` logical, non-simulated deliveries as the denominator. Queued, deferred, retry-scheduled, suppressed and cancelled deliveries are excluded. Provider acceptance is not treated as confirmed delivery. Allowance consumption includes complete usage periods whose `period_start` is inside the interval. Settled credit totals are reported as exact micro-paise strings.

## Delivery, payment and alert inspection

| Method and path | Contract |
| --- | --- |
| `GET /v1/platform/communication/deliveries` | Paged delivery metadata with institute, channel, provider, ownership, status, simulation and creation-date filters. Destinations are masked. |
| `GET /v1/platform/communication/deliveries/:deliveryId` | Safe delivery projection. |
| `GET /v1/platform/communication/deliveries/:deliveryId/attempts` | Up to 100 attempt metadata rows; provider payloads and contact destinations are excluded. |
| `GET /v1/platform/communication/deliveries/:deliveryId/provider-events` | Up to 100 provider event metadata rows; raw webhook bodies are excluded. |
| `GET /v1/platform/communication/purchases` | Paged purchase metadata with institute, status and creation-date filters. Monetary amounts are decimal strings. |
| `GET /v1/platform/communication/purchases/:purchaseId` | Purchase metadata and safe payment evidence. No payment instrument data is returned. |
| `GET /v1/platform/communication/operational-alerts` | Paged communication-related outbox event inspection with institute, status and creation-date filters. This endpoint does not resolve or notify on alerts. |

## Credit adjustment

`POST /v1/platform/communication/institutes/:instituteId/credits/adjustments` requires `communication.credits.adjust` and an `Idempotency-Key` header. Body fields: `adjustment_type`, `direction`, positive exact `amount_micro_paise` decimal string, 10–500 character `reason`, `evidence_reference`, optional `is_test` and optional `related_entry_id` for a compensating adjustment. The database function validates the active platform actor, locks the institute/test ledger scope, prevents duplicate/conflicting keys and negative available balances, and appends an immutable ledger entry carrying the platform actor and evidence reference. A matching retry returns the original entry. Production rejects test-scope adjustments.

## Reused management APIs

Existing managed provider, sender identity, standard template and pricing CRUD APIs remain the system of record. Their read operations now accept `communication.platform.read` in addition to their existing management permission. Mutations remain protected by `communication.providers.manage`, `communication.templates.manage` or `plans.manage`. Plan entitlements remain managed through existing platform plan/feature APIs; COM-BE-23 adds no parallel entitlement endpoints.

## Not implemented in this slice

Platform delivery retry/reconciliation and purchase reconciliation are inspection-only because the current mutations require institute actor context or existing reconciliation constraints. Platform-funded request creation and platform notification persistence have no approved platform ownership/audience/notification contract. No platform alert resolution API, provider quota source or central administrative audit-history API is added. These gaps are recorded in the COM-BE-23 feature status.
