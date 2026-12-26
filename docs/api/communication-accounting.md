# Communication Usage & Credit Accounting API

## Institute accounting reads

These routes require institute authentication and `communication.accounting.read`. They only expose production-scope accounting records and cannot create balances, reservations, adjustments, or purchases.

| Method and path | Contract |
| --- | --- |
| `GET /v1/institutes/:instituteId/communication/usage` | Optional `channel=email|sms|whatsapp`, `from`, `to`, `limit` (1–100), and `offset`. Returns period timezone and boundary snapshots with allowance limit, reserved units, and consumed units. |
| `GET /v1/institutes/:instituteId/communication/credits/balance` | Returns ledger-derived available and reserved INR micro-paise as decimal strings plus reconciliation status. |
| `GET /v1/institutes/:instituteId/communication/credits/ledger` | Optional transaction type/date filters and pagination. Monetary values are decimal strings. Entries are immutable. |

## Platform inspection

`GET /v1/platform/communication/accounting/:instituteId` requires platform authentication and `communication.platform.read` or `subscriptions.read`. Optional `is_test=true` selects the isolated test ledger. It returns recent usage periods, recent ledger entries, and reconciliation output. COM-BE-23 adds paged platform accounting and adjustment contracts in [`platform-communication-admin.md`](platform-communication-admin.md).

## Cost estimate

`POST /v1/institutes/:instituteId/communication/cost-estimate` remains read-only. It includes current allowance reserved/consumed/remaining counters and derived available prepaid credit. The estimate separates gross managed-provider price from expected cost after allowance and indicates the amount covered by available credit. It creates no period, reservation, ledger entry, or provider request.

## Accounting semantics

- Usage periods are institute calendar months resolved by IANA timezone. Historical boundaries and timezone snapshots remain immutable.
- Allowances are separate by external channel; allowance use precedes prepaid credits. An absent allowance feature resolves to zero; enabled null limit means unlimited.
- Credit balances are sums of immutable ledger deltas under institute-level database locks. One rupee equals `100000000` micro-paise.
- Provider status is not billing evidence. Settlement requires explicit billable evidence; unknown outcomes retain holds. Current normalized Meta evidence can identify `billable`, while Resend and MSG91 evidence does not yet authorize automatic settlement.
- Test funding and test delivery reservations use a separate `is_test` ledger/period scope. COM-BE-18 implements server-created Razorpay purchase records, webhook/checkout verification and idempotent funding, but the purchase and accounting workflows still need clean isolated PostgreSQL verification.
- Real dispatch and live payment processing remain disabled. COM-BE-17's batch reservation RPC is not wired into delivery generation.
