# Communication Pricing & Entitlements API

## Platform price administration

Read routes accept `communication.platform.read` or `plans.manage`. Price creation, activation and retirement require platform authentication and `plans.manage`.

| Method and path | Contract |
| --- | --- |
| `GET /v1/platform/communication/prices` | Optional `channel`, `provider`, `category`, `destination_scope`, `status`, `limit`, `offset` filters. Returns provider costs and price history to authorized platform operators. |
| `GET /v1/platform/communication/prices/:priceId` | Returns one price record. |
| `POST /v1/platform/communication/prices` | Creates a new version. Requires channel/provider, ownership model, destination scope, category, billable unit, INR currency, effective start, and managed selling price. Provider cost amount and currency are an optional pair. Institute-owned prices cannot carry StudentConnect selling price or provider cost. Monetary inputs are decimal integer strings. |
| `POST /v1/platform/communication/prices/:priceId/activate` | Activates a scheduled price once its effective start has arrived. |
| `POST /v1/platform/communication/prices/:priceId/retire` | Retires an active/scheduled price with a required 10–500 character reason. |

Price dimensions are channel, provider, provider ownership, destination scope (`GLOBAL` or ISO alpha-2), category, billable unit, currency and effective period. Overlapping periods for an exact scope are rejected. Price versions and already-recorded delivery snapshots are immutable. Provider costs use integer micro-units of the provider cost currency; institute selling prices and estimates use integer micro-paise (`1 INR = 100,000,000 micro-paise`). No rates are seeded by migration.

## Institute reads

Both routes require institute authentication, tenant context and `communication.requests.read`.

| Method and path | Contract |
| --- | --- |
| `GET /v1/institutes/:instituteId/communication/entitlements` | Returns the effective subscription/plan version, per-channel enabled and provider-ownership flags, configured monthly allowance limits, provider account availability and whether prepaid credits are eligible. Actual current counters and balances are available from the COM-BE-17 accounting APIs. |
| `GET /v1/institutes/:instituteId/communication/prices` | Requires `channel`, `category`, and `billable_unit`; accepts `destination_country` and `effective_at`. Resolves only the institute's configured provider and entitled ownership. Returns the managed selling price when available, never provider cost. Institute-owned provider results identify the institute as external billing responsibility and have no StudentConnect selling price. |

Feature definitions are managed by the existing `/v1/platform/features` and `/v1/platform/plans` APIs. COM-BE-16 adds communication keys to the shared platform feature catalog; it does not add separate plan or subscription APIs.

## Cost estimate

See [`communication-requests.md`](communication-requests.md) for `POST /v1/institutes/:instituteId/communication/cost-estimate`. It uses authorized audience resolution, exact approved WhatsApp template categories and rendered SMS segment counts. It includes current allowance and prepaid balance estimates but does not reserve funds or enable external dispatch. See [`communication-accounting.md`](communication-accounting.md) for accounting APIs and precision.
