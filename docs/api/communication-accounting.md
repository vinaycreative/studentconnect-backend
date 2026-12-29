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
- Managed Resend email reservations settle at authoritative provider acceptance (`email.sent` or later acceptance-derived events) for exactly the reserved one recipient unit. Settlement consumes included allowance first, then reserved prepaid credits, through the existing COM-BE-17 resolver. Later delivery confirmation, bounce or complaint does not charge again or reverse settlement.
- A completed accepted Resend attempt queues accounting reconciliation in the same transaction as attempt completion. Reconciliation uses durable attempt evidence and is idempotent. A verified, uniquely matched Resend webhook can settle an uncertain reservation; custom delivery tags allow correlation when worker persistence has not completed. Generic failures, retryable rejections and ambiguous outcomes do not release or settle a reservation.
- A confirmed terminal Resend API rejection (400/401/403/422, or named daily/monthly quota rejection) releases only when no accepted or unresolved attempt exists. Pre-execution cancellation/suppression releases only with an approved reason and no attempt history. Settled or released reservations cannot transition to the opposite outcome. No timeout-based auto-resolution exists.
- Provider status is not generally billing evidence: this Resend rule applies only to verified Resend email events matched to the exact provider configuration, message and recipient. Existing Meta `billing_evidence.billable` reconciliation remains separate; MSG91 does not authorize automatic accounting settlement.
- Test funding and test delivery reservations use a separate `is_test` ledger/period scope. COM-BE-18 implements server-created Razorpay purchase records, webhook/checkout verification and idempotent funding, but the purchase and accounting workflows still need clean isolated PostgreSQL verification.
- Real dispatch and live payment processing remain disabled. COM-BE-44 connects the managed Resend lifecycle to existing COM-BE-17 accounting without changing the production dispatch gate.
