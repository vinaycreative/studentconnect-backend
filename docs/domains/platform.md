# Platform Domain

**Version:** 1.0
**Status:** Approved business requirements
**Database:** [Platform & Shared Infrastructure](../database/07-platform.md)

## Purpose

Manage StudentConnect administration, customer institutes, subscription plans, entitlements, SaaS billing, customer support and shared platform capabilities.

## 1. Internal Administration

- Maintain independent authentication for the StudentConnect internal team.
- Internal accounts are created through controlled onboarding.
- Public platform administrator registration is prohibited.
- Require multi-factor authentication.
- Support configurable internal roles and permissions.
- Allow multiple role assignments.
- Internal platform authorization remains independent of institute authorization.

Suggested internal roles:

- Super Administrator.
- Sales and Onboarding.
- Customer Support.
- Finance.
- Operations.

Internal roles must not automatically grant access to private institute records.

## 2. Customer Management

- Existing institutes and their primary owner authentication accounts (`institute_auth`) represent StudentConnect customer entities.
- Do not maintain duplicate customer profiles.
- Support self-service and assisted institute onboarding.
- Maintain customer onboarding progress and operational status.
- Provide authorized access to customer contact, owner subscription and usage information.
- Support internal customer notes and interaction history.
- Internal customer notes must remain private to authorized platform staff.

Institute lifecycle and subscription lifecycle are independent.

Suspending, deactivating or expiring a subscription must not automatically delete customer data.

## 3. Subscription Plans

- Support configurable commercial subscription plans.
- Support monthly and annual billing intervals.
- Maintain independent plan pricing and included features.
- Preserve published plan versions.
- Changes to commercial pricing or entitlements create new plan versions.
- Existing subscriptions retain their agreed commercial terms until an authorized transition.
- Archived plans must preserve associated subscription history.

Exact plan names, pricing and commercial offerings remain separate business decisions.

## 4. Features and Entitlements

Maintain a common catalog of available product capabilities with explicit entitlement scope:

- Owner-level limits (such as maximum owned institutes).
- Institute-level limits (such as maximum branches, students and employees per institute).
- Boolean feature availability (applying across all institutes covered by the owner's subscription).
- Unlimited usage where explicitly configured (`limit_value` null when enabled).

Entitlements may control institute limits, student limits, branch limits, employee limits, storage, communication usage, website capabilities and other approved features.

- Each plan version defines its included entitlements.
- Customer-specific agreements may override individual entitlements on a subscription.
- Do not duplicate complete plans for minor customer-specific variations.
- Resolve subscription access through an institute's primary owner account, never the logged-in member's personal subscription.
- Enforce effective entitlements independently of user permissions.
- Institute ownership and RBAC roles must not bypass subscription restrictions.
- Entitlement enforcement must occur at the backend.

## 5. Subscription Management

- Subscriptions belong to the global institute owner account (`institute_auth.id`), not individual institutes.
- Each owner account may have at most one effective subscription at a given time, covering all non-deactivated institutes owned by that account within purchased plan limits.
- Employees, professors and other institute members do not require independent subscriptions.
- Subscriptions reference approved published commercial plan versions.
- Preserve agreed pricing, billing interval and subscription dates.
- Support monthly and annual billing intervals.
- Enforce the initial commercial policy:
  - No free trial of real business operations (first institute registration, setup and restricted dashboard exploration remain permitted without payment).
  - Subscription activation strictly after confirmed payment via trusted, authorized workflows (never client-controlled).
  - No grace period initially.
  - Manual renewal (`auto_renew = false`).
  - Early renewal extends from the current subscription expiry as a chained scheduled period.
  - Expired subscriptions restrict paid business operations without deleting customer data.
- Support negotiated customer pricing and entitlement overrides.
- Preserve historical subscription periods and prevent overlapping effective subscriptions.
- Support cancellation reasons and auditability; immediate mid-cycle upgrades/downgrades requiring proration remain deferred.

### Subscription lifecycle

- Scheduled
- Trial (schema-supported; disallowed under initial commercial policy)
- Active
- Past due (schema-supported; disallowed under initial zero-grace policy)
- Expired
- Cancelled
- Superseded

Expired subscriptions restrict paid business operations immediately after `ends_at` without deleting customer records.

Renewal or reactivation must not require recreation of existing institute records.

## 6. Usage Management

- Derive initial usage measurements from authoritative operational records.
- Distinguish owner-level resource usage (owned non-deactivated institutes) from institute-level resource usage (active branches, active employees, active students, etc. per institute).
- Prevent concurrent operations from exceeding configured limits via transactional locking.
- Do not maintain duplicate usage counters without a demonstrated requirement.
- Preserve historical records when customers reach or exceed downgraded limits or when subscriptions expire.
- Apply approved restrictions to new operations rather than automatically deleting existing records.

Ownership transfer, institute deactivation cooldowns and downgrade over-quota operational policies require commercial approval before implementation.

## 7. SaaS Billing

StudentConnect subscription billing is independent of student fee management and operates at the owner account (`institute_auth`) level.

### Invoices

- Generate subscription invoices for applicable owner-level commercial obligations.
- Maintain unique invoice numbers.
- Preserve issued billing information, line items, discounts and applicable taxes.
- Support invoice due dates and historical invoice documents.
- Derive payment and outstanding status from valid allocations.
- Preserve cancelled or corrected invoice history.

### Payments

- Record payments received from customer owner accounts.
- Support partial and advance payments.
- Maintain payment methods, dates and transaction references.
- Support allocation of payments across applicable invoices belonging to the same owner account.
- Exclude pending, failed or voided payments from confirmed collections.
- Prevent duplicate payment records.

### Refunds

- Support authorized partial and full refunds.
- Reference the original confirmed payment.
- Preserve refund reasons and transaction history.
- Reconcile affected invoice allocations.
- Prevent refunds exceeding the available refundable amount.

SaaS payment provider integration remains undecided.

The exclusion of student payment processing does not prohibit future automated SaaS subscription payments.

## 8. Customer Support

- Support customer-created and internally created support tickets.
- Maintain ticket subjects, categories, priorities and lifecycle status.
- Assign tickets to authorized platform staff.
- Support customer and platform staff messages.
- Support attachments and internal support notes.
- Preserve support conversation history.
- Internal support notes must never be exposed to customers.

### Support lifecycle

- Open
- In progress
- Waiting for customer
- Resolved
- Closed

The initial support system is lightweight and is not intended to replace a full enterprise helpdesk.

## 9. Controlled Customer Access

- Support tickets do not automatically authorize private customer data access.
- Exceptional support access requires explicit authorization.
- Access must identify the authorized staff member, institute, permitted scope, reason and expiration.
- Support access must be time-limited and revocable.
- Record applicable access and actions in audit history.
- Unrestricted customer impersonation is prohibited.
- Access must expire automatically when the authorized period ends.

Private customer support access may be deferred until the required security controls are implemented.

## 10. SaaS Reporting

Support authorized reporting for:

- Total and active customer institutes.
- Paying institutes.
- Trial subscriptions and trial conversions.
- Subscription renewals and cancellations.
- Monthly recurring revenue.
- Annual recurring revenue.
- Subscription collections and refunds.
- Outstanding invoices.
- Customer churn.
- Feature and usage information.
- Customer support activity.

Recurring contracted revenue and actual cash collections represent different metrics.

Reports must derive from authoritative customer, subscription and billing records.

## 11. Shared File Management

Provide centralized file management across all business domains.

- Support documents, images, receipts, invoices, attachments and website assets.
- Maintain file metadata and storage references.
- Store actual file content in object storage.
- Validate file type, size, ownership and access.
- Distinguish tenant-owned files from global platform assets.
- Private files require authorized access.
- Public website assets require explicit publication approval.
- Private documents must not become publicly accessible through unrelated workflows.
- File removal must respect references, retention and historical requirements.

Do not introduce separate storage systems for individual business modules.

## 12. Background Processing

Support reliable asynchronous processing for:

- Notification delivery.
- Scheduled reminders and announcements.
- Lecture generation.
- Document generation.
- Website publication.
- Domain provisioning.
- Subscription lifecycle processing.
- Bulk imports and exports.

Business events must be recorded atomically with their originating business transactions.

- Process external operations outside business transactions.
- Support retries and idempotent processing.
- Revalidate applicable business state before scheduled execution.
- Prevent repeated processing from duplicating business effects.
- External provider failures must not invalidate committed business operations.

## 13. Imports and Exports

- Support applicable CSV, Excel and PDF operations.
- Validate imported records before persistence.
- Enforce institute, branch and resource authorization.
- Report validation errors and processing outcomes.
- Track progress for long-running operations.
- Support downloadable output and error reports.
- Protect sensitive input and output files.
- Preserve relevant import and export activity history.

Use shared job tracking rather than separate processing systems for every business domain.

## 14. Audit and Operational Management

Maintain independent platform and institute audit responsibilities.

Audit important operations involving:

- Authentication and access changes.
- Ownership and permission changes.
- Financial corrections.
- Academic record corrections.
- Subscription and entitlement changes.
- Customer suspension.
- Exceptional support access.
- Sensitive administrative activities.

Audit records must preserve the responsible actor, action, affected resource and relevant context.

Audit history must not expose credentials, authentication tokens or unnecessary sensitive information.

Support operational monitoring, automated backups and tested recovery procedures through appropriate infrastructure.

## 15. Business Invariants

- Platform authentication and institute authorization remain independent.
- Existing institutes and their primary owner authentication accounts remain the authoritative customer entities.
- Published commercial plan versions must remain historically accurate.
- Only one effective subscription applies to an owner account at a given time, covering all owned institutes within purchased limits.
- Entitlements and user permissions are independent.
- Subscription expiry must not automatically delete customer records.
- SaaS billing and student finance must remain separate.
- Financial collections, allocations and refunds must remain traceable.
- Internal customer access requires explicit authorization.
- Private files must remain protected.
- Background retries must not duplicate business effects.
- Sensitive administrative changes must be auditable.
- Shared infrastructure must not duplicate domain-specific business logic.

## 16. Dependencies

- Foundation: institutes, owners, memberships and authentication.
- Academic structure and student lifecycle: applicable usage measurements.
- Communication: customer notifications and delivery processing.
- Website: website entitlements and domain provisioning.
- All business domains: files, audit records, imports, exports and background events.

## 17. Pending Decisions

- Commercial plan names, pricing and usage limits (configured via Platform Admin APIs).
- Immediate mid-cycle upgrade, downgrade, over-quota restriction and proration policies.
- Ownership transfer and institute deactivation cooldown / quota-release policies.
- Future trial-period and grace-period enablement policies (initial policy disables both).
- SaaS payment providers and automated billing.
- Invoice taxation and credit-note requirements.
- Subscription refund correction policies.
- Communication/storage usage measurement periods.
- Customer support access approval policies.
- Object storage provider.
- Worker, scheduler and queue implementation.
- Import transaction and partial-success policies.
- Data retention, customer offboarding and backup recovery policies.

Resolve applicable pending decisions before implementing affected operations. Do not independently introduce commercial policies or infrastructure dependencies.
