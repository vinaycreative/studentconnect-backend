# COM-BE-43 — Resend Provider-Aware Delivery Worker

## Status

**PARTIAL — production dispatch remains safely disabled.** This change adds adapter scope validation and an explicit default-off internal gate. It does not connect runtime provider resolution, decrypted credentials, sender validation, reservation verification, or current consent revalidation to the worker. Those are required before this feature can be considered implemented.

## Implemented in this change

- The worker rejects inconsistent provider/channel/ownership/simulation scopes before starting an attempt. A mismatch cannot fall through to the simulated adapter.
- The recognized real adapter scope is limited to StudentConnect-managed `email`/`resend`.
- `realDispatchEnabled` defaults to false. The production worker config sets it to false directly and derives `onlySimulated` from that value. Existing worker enablement cannot turn on real dispatch.
- The existing execution guard still rejects all real deliveries. The Resend adapter remains a separate implementation and is not called by the delivery worker.
- No credentials are decrypted and no provider network requests are made.

## Exact blockers to complete runtime execution

1. `service_claim_due_deliveries(p_only_simulated)` has two modes: simulated-only, or all due deliveries. The non-simulated mode does not join to active accounting reservations, provider ownership/configuration, sender eligibility, or policy/consent state. It can claim arbitrary real deliveries and can consume the bounded batch ahead of eligible records. Do not enable that mode or add a migration without approval. A safe claim contract needs to select only fully eligible managed Resend deliveries, or otherwise isolate their claim path while retaining the existing lease and fencing semantics.
2. The worker claim result does not contain the COM-BE-17 reservation status/scope and complete price snapshot needed to verify active reservation, institute/delivery references, units, and authoritative price before attempt creation.
3. The worker lacks a durable category/purpose/contact-reference tuple for every delivery type. A request row can supply some manual request context, but event and announcement rows need their own authoritative context. Current preferences, contact fingerprint, channel-specific consent and policy cannot therefore be revalidated consistently for every claimed delivery using the present claim payload.
4. COM-BE-44 settlement/release and provider evidence reconciliation remain outstanding. Even with the above checks, production dispatch must stay disabled until COM-BE-44 is implemented and approved.

## Required completion sequence

- Approve and implement the narrowly scoped claim/payload contract after the accounting and consent fields are agreed.
- Add runtime provider resolution tied to the exact delivery snapshot; decrypt only after confirming the managed provider config is active, remotely verified, correctly assigned and `email`/`resend`.
- Validate the selected active, remotely verified managed sender and sending-domain match without substitution.
- Verify active reservation and immutable price snapshot plus current entitlement, policy, recipient, contact fingerprint, preferences and consent before `service_start_delivery_attempt`.
- Run isolated worker tests whose fixture queue cannot claim shared pending deliveries; intercept all Resend transport.
- Keep dispatch gated until COM-BE-44 and separate release approval.

## Verification

The unit regression covers simulated selection, recognized managed Resend scope, unsupported channel/provider, ownership mismatch, simulation-scope mismatch, default disabled configuration, and the existing real-delivery guard. These checks do not prove live worker integration or provider resolution. Test, lint, typecheck and build results are recorded in the task completion report.
