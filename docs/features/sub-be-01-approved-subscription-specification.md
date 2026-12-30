# SUB-BE-01 — Approved Subscription Specification & Backend Alignment

- **Status:** Specification and alignment complete; implementation not started
- **Approved:** 2026-12-30
- **Authority:** Product-owner approved commercial model; DEC-2026-074
- **Next task:** SUB-BE-02 — Commercial Plan Catalog & Yearly Pricing

## Scope and authority

This document is the authoritative approved product specification for SaaS subscription pricing, plan capacity, feature access, communication allowances, and lifecycle policy. It supersedes conflicting *policy values* in DEC-2026-011 and earlier subscription feature docs, while preserving those records as historical decisions about architecture and implementation. It does not approve runtime or database changes. Current implementation is described separately below and in the existing feature records.

Reuse the current global, database-driven `platform_plans` → `platform_plan_versions` → `platform_plan_entitlements` catalog, `platform_features`, owner-level `platform_subscriptions`, `platform_subscription_overrides`, trial claim, lifecycle and entitlement snapshot architecture. Do not create a parallel subscription system. Keep plans, prices, limits and entitlements in versioned database records rather than application constants.

## Approved commercial plans

Prices are INR, GST-exclusive, and yearly paid terms are one year. Applicable GST is added at checkout. There is no annual discount calculation. Payment gateway selection is deferred. Monthly billing may remain representable internally but is not a customer offering.

| Plan | Price | Term |
|---|---:|---|
| Free Trial | ₹0 | 30 days, independent of paid plans |
| Starter | ₹14,999 | 1 year |
| Growth | ₹29,999 | 1 year |
| Professional | ₹59,999 | 1 year |

All plans allow one institute per owner and enable the complete application functionality. Plans vary by capacity and communication allowances only.

## Approved resource limits

Unless marked owner scope, limits apply per institute. Unlimited means the existing unlimited entitlement representation (enabled limit with null limit value), where supported.

| Resource | Trial | Starter | Growth | Professional | Proposed entitlement mapping |
|---|---:|---:|---:|---:|---|
| Institutes per owner | 1 | 1 | 1 | 1 | `institutes.limit` (owner) |
| Active branches | 1 | 1 | 2 | 3 | `branches.limit` (institute) |
| Active students | 100 | 200 | 400 | 500 | `students.limit` (institute) |
| Active employees | 3 | 5 | 10 | 20 | `employees.limit` (institute) |
| Staff accounts | 3 | 10 | 20 | 20 | New key required; separate semantics from employee records |
| Professors | 3 | 10 | 20 | 30 | New key required; professor profile/assignment count semantics unresolved |
| Custom roles | 3 | 20 | 30 | 40 | New key required |
| Academic sessions | 10 | 20 | 30 | 40 | New key required |
| Courses | 3 | Unlimited | Unlimited | Unlimited | New key required |
| Subjects | 3 | Unlimited | Unlimited | Unlimited | New key required |
| Batches | 1 | 10 | Unlimited | Unlimited | New key required |
| Classrooms | 1 | 10 | Unlimited | Unlimited | New key required |
| Enquiries | 100 | Unlimited | Unlimited | Unlimited | New key required |
| Enrollments | 100 | Unlimited | Unlimited | Unlimited | New key required |
| Assignments | 5 | Unlimited | Unlimited | Unlimited | New key required |
| Examinations | 1 | Unlimited | Unlimited | Unlimited | New key required |
| Website pages enabled | Yes | Yes | Yes | Yes | `website.enabled`; this is access, not a page count |
| Custom domains enabled | Yes | Yes | Yes | Yes | `website.custom_domain`; access, not a numeric quota |
| Communication templates | 5 | Unlimited | Unlimited | Unlimited | New key required |
| Communication senders | 5 | Unlimited | Unlimited | Unlimited | New key required |
| File storage | 5 GB | 50 GB | 100 GB | 200 GB | New key required; GB/byte and accounting policy unresolved |

Do not change these values silently. The catalog is global, while institute-scoped limits are evaluated per institute and `institutes.limit` at owner scope.

## Approved feature access

All plans enable the feature groups below. Map to existing stable gates where possible; do not create a distinct entitlement for every listed user-facing feature when one existing gate/dependency covers the same capability.

| Approved feature groups | Existing mapping | Alignment required |
|---|---|---|
| Institute management; branch management; employee management; professor management; roles and permissions | Quota keys exist for institutes, branches and employees. No broad group boolean gates. | Keep authorization permissions distinct from subscription entitlements; add gates only where needed to enforce plan feature access. |
| Enquiry management; student management; admission management | `students.limit` covers active students only. No enquiry, enrollment or admission gate/limit. | Add required quota keys and enforcement; map admission to student/enrollment workflow. |
| Fee management | `fees.enabled` | Enable in each approved plan; existing route gate remains reusable. |
| Expense management | No corresponding plan gate identified. | Add/reuse gate after inventorying expense routes. |
| Academic management; attendance; learning materials; assignments; examinations and results | `academic.enabled` | Reuse this gate where it already covers the module; define quota keys for the separately limited resources. |
| Reports and analytics | No corresponding plan gate identified. | Add/reuse gate after route inventory. |
| Student portal | `student_portal.enabled` | Enable in every plan. |
| Institute website; custom website domain | `website.enabled`, `website.custom_domain` | Enable in every plan. |
| In-app notifications; announcements | No separate entitlement needed for the approved complete application access; announcements use existing application workflows. | Ensure no plan configuration unintentionally disables these capabilities. |
| Email, SMS, WhatsApp communication | `communication.email.enabled`, `.sms.enabled`, `.whatsapp.enabled` | Enabled in every plan, including SMS/WhatsApp with zero included allowance. Entitlement means access, not funding or production readiness. |
| Communication templates; bulk communication; scheduled communication; automated reminders | No separate catalog keys identified; existing communication APIs/policies govern availability. | Keep common communication gate/dependencies; decide whether any further plan-specific gate is needed during implementation inventory. |
| Managed and institute-owned email/SMS/WhatsApp providers | Existing `.managed_provider` and `.institute_provider` boolean keys for each channel | Enable both ownership-model entitlements in all plans, subject to provider setup, consent, policy and delivery readiness. |
| Prepaid communication credits | `communication.prepaid_credits.enabled` | Enable in all plans; prepaid balance/accounting remains separate from SaaS subscription billing. |

Feature access approval does not certify incomplete integrations as production-ready. Current external delivery is constrained by the COM-BE-37 accounting/dispatch state and later communication work.

## Approved communication allowances

Allowances are institute-scoped. Included amounts are units, not currency.

| Allowance | Trial total (30 days) | Starter monthly | Growth monthly | Professional monthly |
|---|---:|---:|---:|---:|
| Email recipients | 100 for entire trial | 500 | 1,000 | 2,000 |
| SMS segments | 0 | 0 | 0 | 0 |
| WhatsApp messages | 0 | 0 | 0 | 0 |
| In-app notifications | Unlimited | Unlimited | Unlimited | Unlimited |

Paid email allowances reset on the existing institute-local calendar-month boundary. Trial email allowance is a single 100-unit lifetime-of-trial amount and must not reset monthly. Managed-provider sends consume the applicable included allowance first and then eligible prepaid credits under the existing accounting policy. Institute-owned provider sends consume neither managed allowance nor credits. In-app notifications consume no external allowance. SMS and WhatsApp remain enabled with zero included units; paid usage/credit behavior must use the existing accounting rules and must not be inferred as free.

Existing feature keys `communication.email.monthly_allowance`, `communication.sms.monthly_allowance`, and `communication.whatsapp.monthly_allowance` are institute-scoped limit entitlements. COM-BE-16/17 already resolve entitlement snapshots and reserve included allowance/credits, with usage periods keyed to subscription and plan version. Compatibility work is required for the trial's one-time email allowance because current schema/RPC language and period model describe monthly allowances. Verify that institute-owned provider requests do not reserve managed allowance; any mismatch is an implementation blocker. Existing product documentation marks external dispatch as incomplete/disabled, so no allowance entry authorizes live sending.

## Approved trial lifecycle

- One independent, no-payment-details, 30-day trial per owner account, automatically activated after successful email verification.
- All application features enabled, subject to trial resource limits.
- No automatic charge. Platform administrators may extend a trial only through an authorized mechanism with auditable attribution.
- Expiry reminders planned for 7, 3 and 1 day before expiry.
- Expiry preserves all customer data.
- A paid purchase verified during an active trial is recorded as scheduled after the trial end. The remaining trial stays intact and paid entitlements do not become active early.

The existing one-time trial claim (`platform_subscription_trial_claims`, `service_claim_owner_trial`) is reusable and owner-unique. SUB-BE-03 publishes a new 30-day trial version and leaves version 1, existing subscription terms, references and claims untouched. Existing activation creates the trial after verified email. The payment-confirmed renewal RPC can chain a published paid version as `scheduled` at the latest active/scheduled subscription's `ends_at`; the activation RPC remains unavailable for overlapping direct activation. Trial-to-paid support uses that existing renewal chain and temporal exclusion, with payment workflow and duplicate payment-event handling remaining later billing work.

## Approved paid lifecycle

- **Purchase:** yearly only; full yearly payment; GST added at checkout; activate or schedule only on verified payment. Failed payment does not activate access. Invoices and payment history are required. Authorized administrators may record verified offline payment. No payment gateway is selected.
- **Renewal:** manual only. Early renewal extends from the current expiry. Renewal after expiry starts at successful payment. Failed renewal leaves a valid existing period unchanged. Duplicate payment events cannot create duplicate subscriptions. Planned reminders: 30, 15, 7, 3 and 1 days before expiry.
- **Upgrade:** prorated, retaining original expiration; upgraded entitlements activate after verified payment. Calculation, rounding and tax policy are unresolved; do not implement an assumed formula.
- **Downgrade:** effective at expiry / next paid period. Never delete resources automatically. Usage above target limits must be addressed before lower-plan activation. Over-quota transition details remain unresolved.
- **Cancellation:** no immediate paid access loss; access continues through paid expiry. Preserve data. Refund policy is undecided.

Current subscription tables/RPCs support monthly and annual version terms, activation after confirmed payment, manual renewal, chained scheduled early renewal, cancellation and lifecycle sync. They do not implement SaaS invoice/payment/allocation/refund entities or gateway processing. `docs/database/07-platform.md` documents those future entities. Upgrade/proration and downgrade policies remain incomplete.

## Approved expired access and retention

- **CRM:** login and existing records remain available read-only; block business create/update, admissions and fee collection. Keep subscription purchase and renewal available.
- **Student portal:** login and authorized existing information remain readable; block business mutations and interactive academic submissions.
- **Public institute website:** suspend serving after expiry; preserve content, configuration and domain links so service can be restored after reactivation.
- **Data:** no automatic deletion; retention policy is deferred.

Current `requireActiveSubscription` resolves through the primary owner and correctly validates tenant context, but rejects expired/unsubscribed requests without a read-only mode. Routes apply this middleware to read and write endpoints alike. Evolving this behavior requires route/action classification or a safe equivalent; authentication, institute context, RBAC, branch checks and RLS remain mandatory for reads. Subscription purchase/renewal and permitted read routes need explicit handling. Website serving suspension/restoration also needs an explicit server-side policy. This spec does not authorize implementing these changes.

## Existing architecture assessment

Reusable components verified in source and migrations:

- Catalog: `platform_plans`, immutable/versioned `platform_plan_versions`, `platform_features`, `platform_plan_entitlements`; admin `/v1/platform/plans*`, public `/v1/plans*`.
- Ownership and state: owner-level `platform_subscriptions`, `platform_subscription_overrides`, owner-primary-institute resolution, temporal exclusion and current-row uniqueness.
- Trial: `platform_subscription_trial_claims` and service-only atomic claim after email activation.
- APIs: owner `/v1/subscriptions/*`, institute entitlement/usage snapshots, platform administration `/v1/platform/subscriptions/*` and `/v1/platform/owners/*`.
- Enforcement: `requireActiveSubscription`, `requireFeatureEntitlement`, workspace state and DB quota RPC/locks for institute, branch, employee and student limits (confirm exact route and status semantics when implementing).
- Lifecycle: service-only activate, renew, cancel and sync RPCs; lifecycle scheduler and subscription-expiry notifications exist.
- Communication: COM-BE-16 feature keys, COM-BE-17 allowance and prepaid-credit reservation/accounting, COM-BE-18 payment records for communication credit purchases. Those are not SaaS subscription payments.
- Billing: future SaaS invoice/payment/allocation/refund entities are documented in `docs/database/07-platform.md`; they are not implemented by the subscription feature.

## Current versus approved behavior

| Area | Current implementation | Approved target / gap |
|---|---|---|
| Commercial catalog | Versioned DB catalog; generic baseline keys; monthly and annual intervals supported. | Three paid annual plans at approved prices plus a 30-day free trial. SUB-BE-02 configures records; no price constants. |
| Trial | Automatic one-time owner claim after verified email; current documented/configured term 14 days and limited entitlements. | 30 days, full application features, approved trial capacities and 100 total email recipients. |
| Resource quotas | Enforcement/data counters exist for institutes, branches, employees, students. | Define entitlement keys, counting semantics, atomic enforcement and usage reporting for all other approved quotas. |
| Communication | Monthly allowance keys and accounting reservation paths exist; external dispatch readiness is incomplete. | 100 one-time trial email units; paid monthly email values; 0 SMS/WhatsApp included; provider ownership exclusions and in-app unlimited behavior must be preserved. |
| Paid activation | Verified-payment platform/server workflows; active/scheduled rows and early renewal chaining. | Annual-only customer plans; verified purchase while trial active must schedule after trial, with no overlap or early paid entitlements. |
| Renewal | Manual; early extension supported; expiry lifecycle sync. | Preserve approved reminders and post-expiry start semantics; failure/idempotency coverage required. |
| Upgrade/downgrade | Immediate proration and over-quota transitions are unresolved/not implemented. | Upgrade keeps expiry and requires verified payment; downgrade at expiry after over-quota resolution. Financial and transition details still need decisions. |
| Cancellation | Cancellation does not delete data; current policy retains access through expiry. | Approved behavior aligns; verify edge cases and explicit canceled-period access. |
| Expired access | Broad subscription middleware blocks guarded reads and writes; tenant/RBAC layers exist independently. | CRM/student portal read-only with specified mutation blocks; subscription management remains accessible; website serving suspended and restorable. |
| SaaS billing | No invoice/payment/allocation/refund implementation; gateway deferred. | Invoice/payment history and authorized offline payment recording required before billing completion; gateway selection remains deferred. |

## Open decisions and implementation blockers

Before enforcement work, define for each new quota: active versus historical counting; archived/soft-deleted treatment; restore/reactivation behavior; employee versus staff membership versus professor relationship; concurrent create/update serialization and cross-resource transaction boundaries; which operations consume or release quota. Also define storage metering source, included file classes, GB decimal/binary conversion, and reservation/update behavior. Define exact counters for custom roles, academic sessions, courses, subjects, batches, classrooms, enquiries, enrollments, assignments, examinations, templates and senders.

Additional unresolved product decisions: upgrade proration formula, rounding and GST/tax treatment; downgrade behavior when over limit at expiry and what “addressed” means; refund policy; GST invoice/legal calculation requirements; admin trial-extension limits/audit fields; payment confirmation/idempotency requirements for a scheduled paid successor; and whether existing monthly historical versions remain purchasable only by grandfathered customers or are hidden from every new public/catalog purchase path.

Technical blockers: trial-wide email allowance representation versus monthly usage periods; enforcement for the approved trial resource quotas that do not yet have existing entitlement definitions; safe read-only access classification across CRM and student portal routes; website expiry serving control and restoration; and invoices/payment history/offline-payment records. No authorized, audited trial-extension mechanism exists. Provider setup, consent and COM-BE external delivery readiness remain independent requirements even though plan access is approved.

## SUB-BE-01 completion boundary

This task changes documentation only. It creates no catalog records, changes no customer/subscription data, adds no migrations, and changes no runtime behavior. SUB-BE-02 may configure the commercial plan catalog and yearly pricing only after honoring this specification; implementation of quotas, billing, lifecycle changes and expired access belongs to later scoped tasks.
