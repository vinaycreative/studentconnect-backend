# COM-BE-41 — External Email Request & Delivery Orchestration

## Implemented lifecycle

Immediate manual email submissions now resolve the configured channel stack and managed email entitlement, then resolve the audience, current contact, policy, preference and matching consent. Only an active, remotely verified StudentConnect-managed Resend provider and its active, remotely verified assigned managed sender can enter preparation. Dispatch `available` remains false; provider and sender responses expose a separate safe `preparation_available` flag.

After the existing idempotent request RPC commits, the service uses the existing delivery generator to create per-recipient, non-simulated `queued` delivery rows. Email templates render recipient-specific subject/text into each delivery snapshot; custom email composition is snapshotted the same way. Current normalized contact HMAC must still match the request recipient record. Request retry reuses the same request ID and delivery idempotency key; an existing row is reported separately and is not inserted again. Existing in-app request outbox handling remains independent.

Prepared rows do not have price or reservation snapshots. The delivery worker remains hard-coded simulated-only, and the managed-delivery execution billing guard still blocks any row without a reservation. No Resend adapter call, network request, or email send was made.

## Preserved or explicitly blocked behavior

- In-app-only and simulated request paths keep their existing routing. Simulated generation still requires the keyed contact hash and exact current channel contact.
- Manual email consent and institute policy are the only eligibility path relaxed under DEC-2026-071. Automatic event/reminder eligibility remains `EXTERNAL_POLICY_PENDING`; SMS, WhatsApp and institute-owned providers remain unavailable for non-simulated preparation.
- Partial in-app requests can proceed when email provider, sender, entitlement, recipient eligibility, attachment or scheduling conditions block email; the response exposes the email preparation block.
- Scheduled non-simulated email preparation is not connected to the scheduler. Scheduled email-only requests are rejected; partial in-app requests can continue with email blocked.
- External email request attachments are not carried by the current delivery snapshot/Resend adapter, so preparation is blocked when attachments are present.

## Verification

| Check | Result |
| --- | --- |
| Full unit suite | PASS — 64 files, 338 tests |
| Focused communication/provider/sender/email tests | PASS — 6 files, 23 tests |
| Lint | PASS — `npm run lint` |
| Typecheck | PASS — `npm run typecheck` |
| Production build | PASS — `npm run build` |
| Local communication integration suites | BLOCKED — 4 files failed during institute setup with HTTP 409 `INSTITUTE_SETUP_ALREADY_COMPLETED`; their notification/delivery assertions did not run. No database reset was run. |
| Authenticated live managed Resend preparation | NOT VERIFIED — local integration setup failed before provider or request workflows; no Resend API was called. |

## Remaining requirements

COM-BE-42 must resolve authoritative managed pricing and atomically reserve allowance/credits before prepared rows can be made claimable. COM-BE-43 must add the provider-aware worker path behind explicit activation gates; COM-BE-44 must settle, release or hold accounting from supported evidence. The scheduler needs an idempotent email preparation boundary before scheduled manual email can be supported. Attachment support requires a delivery snapshot and provider mapping contract.
