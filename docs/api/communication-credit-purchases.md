# Communication Credit Purchases API

All institute endpoints are under `/v1/institutes/:instituteId`. Amounts are decimal strings in micro-paise unless the Razorpay Checkout contract explicitly says integer paise. `INR` is the only currency. Purchase endpoints are disabled unless Razorpay mode, credentials, purchase limits and tax policy configuration are complete.

## Create checkout order

`POST /communication/credits/purchases`

Headers: `Idempotency-Key: <stable caller key>`.

```json
{ "credit_amount_micro_paise": "100000000" }
```

Success returns purchase ID/reference, Razorpay order ID, public Razorpay key ID, integer payable amount in paise, currency, requested credit amount and current purchase status. The response never contains a key secret. Reuse of an idempotency key with different amount or tax-policy fingerprint returns `409 PURCHASE_IDEMPOTENCY_CONFLICT`. An ambiguous order creation returns `202` with `reconciliation_required`; callers must reconcile the same purchase.

## Read purchases

- `GET /communication/credits/purchases?limit=25&offset=0`
- `GET /communication/credits/purchases/:purchaseId`

Both are restricted to the active institute and require `communication.credits.read`.

## Verify checkout

`POST /communication/credits/purchases/:purchaseId/verify`

```json
{ "razorpay_payment_id": "pay_...", "razorpay_signature": "<64 hex characters>" }
```

The server resolves the expected order from its purchase row, validates the Checkout HMAC, fetches the payment from Razorpay, compares order, amount and currency, and funds only a captured payment. Authorized or otherwise uncaptured payments remain unfunded.

## Reconcile

`POST /communication/credits/purchases/:purchaseId/reconcile` performs a single provider lookup using the persisted order or unique receipt, then checks payments for that order. It returns `202` while the outcome remains unresolved. The database allows at most five explicitly claimed attempts, then moves the purchase to financial review. It never creates a replacement order.

## Provider webhook

`POST /v1/webhooks/payments/razorpay` accepts documented payment, order, refund and dispute events with valid signature and event-ID headers. Persisted payment events are handled asynchronously through the transactional outbox. Refund and dispute evidence moves the purchase to financial review; it does not automatically reverse credits.

## Authorization and operational constraints

Purchase initialization requires active membership, owner/all-branch access, the purchase permission, active subscription and prepaid-credit entitlement. Inactive, branch-limited, cross-tenant, mismatched environment, invalid precision and out-of-policy requests are rejected. Live configuration is refused outside production; test configuration is refused in production. No payment provider call happens in a database transaction.
