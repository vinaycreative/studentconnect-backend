# SUB-BE-04 — Feature Entitlement Configuration

- **Status:** Complete for published plan configuration; one lifecycle mapping gap recorded
- **Branch:** `feat/sub-be-04-feature-entitlement-configuration`
- **Policy authority:** [Approved subscription specification](sub-be-01-approved-subscription-specification.md), especially its 35-row feature mapping.

## Goal and scope

Verify that the current trial v2 and Starter, Growth and Professional annual v1 configurations expose the approved feature groups through existing Boolean entitlements, shared module gates and application permissions. Preserve published versions, numeric terms, existing overrides, authorization, tenant boundaries and provider/accounting readiness. No new entitlement definitions or migration are planned because the local published configurations already contain the approved Boolean keys and values.

## Existing contract

- Active subscriptions resolve plan entitlements; subscription overrides take precedence over the plan value.
- Missing entitlements resolve disabled with source `default_disabled`. Expired, scheduled and absent subscriptions resolve all active features disabled. An enabled numeric feature with a null limit is unlimited; zero is a configured zero allowance and does not disable its separate channel Boolean.
- Core Boolean keys are owner-scoped: `academic.enabled`, `fees.enabled`, `student_portal.enabled`, `website.enabled`, and `website.custom_domain`.
- Communication Boolean keys are owner-scoped: `communication.email.enabled`, `communication.email.institute_provider`, `communication.email.managed_provider`, `communication.sms.enabled`, `communication.sms.institute_provider`, `communication.sms.managed_provider`, `communication.whatsapp.enabled`, `communication.whatsapp.institute_provider`, `communication.whatsapp.managed_provider`, and `communication.prepaid_credits.enabled`.
- The mapping of all 35 approved feature groups to plan gates, module permissions and dependencies is maintained in the authoritative subscription specification. Do not add per-group Boolean keys.
- Public plan API exposes configured entitlements. Owner and institute entitlement APIs expose effective entitlement state subject to subscription state, owner resolution, tenant isolation and authorization. Entitlement data does not expose credentials or prove operational readiness.

## Verification

1. Read-only local catalog inspection found trial v2 and Starter/Growth/Professional annual v1 published; each current version has all 15 approved owner-scoped Boolean keys enabled. Existing numeric limits and prices match the approved catalog. Historical trial v1 remains unchanged.
2. Effective entitlement tests resolve all 15 Boolean keys from each of the four current versions. A missing trial monthly email allowance stays `default_disabled`; zero SMS/WhatsApp allowance does not turn off their channel Boolean; explicit false override wins; missing, unsubscribed, expired and future-scheduled states return disabled effective access.
3. Activation integration verifies the active trial owner API and institute-scoped API expose enabled trial feature entitlements. Existing tenant, role and branch authorization regressions remain in the focused suite.
4. Focused catalog, subscription, institute and communication-accounting suites pass (7 files / 22 tests). Typecheck, lint and production build pass. No migration, plan-version update, external message or provider operation was performed.

## Known gaps

- The academic reports routes currently use report read permissions but do not invoke active-subscription or `academic.enabled` middleware. Keep this route-level lifecycle/read-only classification for SUB-BE-12; no report-specific entitlement was introduced.
- External dispatch remains subject to existing provider/accounting readiness. Boolean access is not proof that a send is funded or operationally available.
- Trial-wide email consumption and additional numeric resource quotas remain assigned to SUB-BE-11 and their respective quota tasks.

## Known operational boundaries

Trial-wide email consumption remains SUB-BE-11. Staff-account counting, professor, custom-role, session, course, subject, batch, classroom, enquiry, enrollment, assignment, examination, template, sender and storage quota definitions/enforcement remain assigned to their relevant follow-up tasks. Existing `employees.limit` does not settle whether employee and staff-account counts are equivalent. Managed provider, consent, template/sender approval, balance and dispatch readiness remain independent of the Boolean plan entitlement.
