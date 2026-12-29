# COM-BE-37 — External Delivery, Accounting & Security Completion

- **Status:** Partial; delivery and accounting integration remains blocked
- **Branch:** `feat/com-be-37-external-delivery-accounting-security`

## Verified implementation

- Existing provider adapters cover Resend, SMTP, MSG91 SMS, Meta Cloud API, MSG91 WhatsApp and simulated providers.
- Automatic external eligibility remains fail-closed in `evaluateCommunicationEligibility`; COM-BE-41 separately permits only eligible manual email requests to prepare managed Resend rows without making them executable.
- Consent contact fingerprints use HMAC-SHA256 with `COMMUNICATION_CONSENT_KEY`; local-only development can use the local Supabase service key. Provider credential envelopes use AES-256-GCM and require a configured 256-bit encryption key.
- Delivery recovery already marks started attempts uncertain rather than blindly retrying them. Provider webhook reconciliation has monotonic-state checks and event deduplication.
- Pricing, reservation, settlement and release RPCs exist, including atomic batch reservation and idempotent reservation resolution. The request submission and delivery worker paths do not call them. Delivery generation does not persist price snapshots or reservations. The worker is hardwired to the simulated adapter and keeps real delivery disabled.
- Website enquiry stores contact and privacy acknowledgment timestamps, but no channel-specific consent evidence. It cannot authorize email, SMS or WhatsApp marketing or follow-up by itself.

## Changes in this task

- Removed delivery generation's unsalted SHA-256 fallback. It now requires the request recipient's existing keyed consent hash and the same canonical email/phone validation used by consent targeting; otherwise it skips the external delivery record.
- Blank optional numeric delivery, outbox worker and scheduler environment values now use documented defaults. Nonblank invalid values still fail validation.
- Existing provider and real-delivery safeguards remain enabled.

## Remaining blockers

- Managed external deliveries are not connected to authoritative price resolution, usage period creation, atomic reservation, settlement or release. Real delivery remains disabled.
- Institute-owned provider billing semantics are not defined by current pricing/reservation rules. No charge or refund behavior is inferred.
- Automatic event consumers persist in-app notices but do not create eligible external request deliveries. Consent is not inferred from institute policy or website privacy acknowledgment.
- Delivery worker does not resolve/decrypt per-tenant credentials or route to real provider adapters. No real provider request was made.
- No focused local simulated accounting end-to-end workflow was available in the existing fixture: integration fixtures currently fail during setup with HTTP 409 (`INSTITUTE_SETUP_ALREADY_COMPLETED`).
- COM-BE-36 is merged in `features/notification-module` (merge `b30ab54`) and is recorded complete in `docs/STATE.md`.

## Verification

- Local migrations through `20261228045000` applied without reset.
- Trial, subscription reminder, adjustment, threshold crossing, provider transition, and terminal request notification RPCs were exercised inside rollback-only local PostgreSQL transactions.
- Current verification after these changes: typecheck, lint, build and all unit tests (62 files / 325 tests) pass. COM-BE-37 local end-to-end accounting/provider integration was not verified; an existing COM-BE-18 local integration fixture failed setup with HTTP 409 (`INSTITUTE_SETUP_ALREADY_COMPLETED`).
- No real provider request, payment, production database operation, or frontend change was made.
