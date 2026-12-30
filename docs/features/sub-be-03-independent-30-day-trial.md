# SUB-BE-03 — Independent 30-Day Trial Lifecycle

## Status

Implemented locally on `feat/sub-be-03-independent-30-day-trial`. Both migrations are applied locally; no hosted migration was run.

## Implementation

- Migration `20261230110000_sub_be_03_independent_30_day_trial.sql` updates the existing `trial` plan identity's display name and description and publishes its next annual-internal version at INR 0 for 30 days. Version 1 remains published with its original 14-day terms and subscription/claim references. Replaying the migration recognizes the exact version and does not rewrite published terms.
- The new version configures existing limits `institutes.limit=1`, `branches.limit=1`, `students.limit=100`, `employees.limit=3`; enables academic, fees, student portal, website, custom domain, communication channels, managed and institute-owned provider options, and prepaid credits; and sets SMS/WhatsApp allowance entitlements to zero. The monthly email allowance is omitted so it cannot incorrectly reset a trial-wide allowance.
- Existing email activation continues to call `service_claim_owner_trial` atomically after email verification. That RPC selects the highest effective published trial version and takes `trial_days` from it. Registration alone does not claim a trial. Existing owner row lock, immutable unique claim, and subscription-history checks remain the eligibility controls.
- Public plan APIs expose `plan_type: "trial"` and `billing_interval: "trial"`; the database version retains its required internal `annual` enum. Paid annual filters omit the trial. Subscription history keeps the historical 14-day plan label for version 1 despite the current plan identity name.
- Expiration continues to use each subscription's stored `ends_at`, exact `<= now()` lifecycle boundary, effective-status calculation and idempotent lifecycle sync. No expiry path deletes data or creates/charges a paid subscription.
- Migration `20261230110001_sub_be_03_trial_successor_scheduling.sql` updates the existing payment-confirmed renewal RPC to include an active trial when choosing its predecessor. A published paid version is scheduled at the trial's exact stored `ends_at`; the temporal exclusion prevents overlap and paid entitlements do not become effective early. An isolated integration fixture verifies this path.

## Verified architecture and gaps

- Existing platform administration has no trial extension operation. The subscription immutability trigger protects original subscription dates and no audited extension fields/workflow exist. A future mechanism needs permission checks, actor/reason audit, extension bounds, and policy for scheduled successors and trial-wide communication allowance accounting. No direct expiry mutation was added.
- The approved 100-recipient email allowance for the entire trial cannot be represented correctly by `communication.email.monthly_allowance`; its trial-wide accounting and consumption changes remain SUB-BE-11. Existing supported quota keys were configured only. Staff, professor, custom-role, academic-session, course, subject, batch, classroom, enquiry, enrollment, assignment, examination, template, sender and file-storage enforcement remains pending their approved follow-up work.
- Existing provider readiness, consent, authorization and external-delivery safety checks remain authoritative. Enabled trial provider entitlements do not authorize production sends.
- The public plan projection does not add a frontend countdown. The existing activation and subscription responses provide backend start/end timestamps.
- Payment collection, checkout and verified-payment event idempotency are not implemented here.

## Acceptance and verification

The local catalog is version 2, published, INR 0, and 30 days. Focused integration tests cover public plan projection and filters, registration without a claim, activation into version 2, exact 30-day stored period, repeated claim idempotency, current subscription status/version, and a scheduled paid successor at trial expiry. Both migrations replay locally. Typecheck, lint and build pass; the three focused integration files pass (5 tests total).
