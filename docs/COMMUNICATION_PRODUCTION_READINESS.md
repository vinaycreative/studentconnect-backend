# Communication Production Activation Checklist

**Current verdict: NOT READY.** Local simulation and passing unit tests do not authorize provider dispatch or live payment processing. Do not enable external delivery until each applicable technical, operational, commercial and regulatory gate below is closed.

| Area | Current evidence | Activation requirement |
| --- | --- | --- |
| Resend | Adapter and unit tests exist; no live sends performed. | Provision account and sending-only key, verify sending domain and DNS, approve sender identity, configure quotas/rate limits and register authenticated webhook. |
| Institute SMTP | TLS-required adapter and private-network/DNS-rebinding safeguards exist. | Review production egress policy and allowlist, provision tenant credentials securely, verify sender and run approved connectivity checks. |
| MSG91 SMS | Adapter and status mapping exist; dispatch disabled. | Provision account, DLT principal/entity/header and approved content templates; confirm sender/template mapping, commercial terms and callback authentication. |
| Meta WhatsApp | Adapter foundation exists; provider template component/media mapping is incomplete. | Approve StudentConnect/institute onboarding model, WABA and phone-number ownership, app credentials, templates/languages, sender verification, privacy and webhooks. |
| MSG91 WhatsApp | Adapter foundation exists; dispatch disabled. | Confirm integrated number/account ownership, approved template mappings, commercial terms and authenticated callbacks. |
| Credential encryption | Dedicated `COMMUNICATION_CREDENTIAL_ENCRYPTION_KEY` and key-version/key-rotation code are defined. | Provision managed secret storage, backup/recovery and rotation runbook; verify production config without exposing keys. |
| Consent references | `COMMUNICATION_CONSENT_KEY` is required for stable contact-specific evidence; local-only fallback exists for development. | Provision a separate production key with rotation and data continuity policy; approve consent/legal wording, retention and student/guardian actor rules. |
| Webhooks | Signature and durable dedupe logic exist. | Register production endpoints, verify exact provider account/signing secrets and raw-body handling, monitor replay/unmatched/conflicting callbacks. |
| Pricing and allowances | Configurable exact micro-paise prices, period snapshots and accounting RPCs exist. | Approve managed cost vs selling price, plan allowances, billable evidence, taxes, invoice/refund/dispute policies and mid-period plan-change rules. |
| Credit purchases | Razorpay order verification and idempotent local funding RPCs exist; live mode is disabled. | Provision live account/keys and webhook, approve tax/receipt/refund/dispute policies and verify funding/reconciliation in isolated production-like testing. |
| Reservation and settlement | Atomic accounting RPCs exist. | Complete COM-BE-17 wiring into request/delivery generation and prove full bulk reserve, allowance-first use, rollback, settle/release and concurrent financial invariants. |
| Worker | Separate worker entry point and bounded lease/fencing implementation exist. | Deploy with controlled concurrency, health/lag/failure alerts, graceful shutdown, restart recovery, capacity limits and runbook. Isolated worker integration tests must pass first. |
| Data operations | Migrations and local schema exist. | Review clean migration replay in disposable PostgreSQL, production migration plan, backups/restore, retention/deletion, incident response and audit access. |

## Release gates

1. Keep the external delivery execution guard closed until accounting reservation and settlement are integrated and independently verified.
2. Keep `RAZORPAY_MODE` non-live until external account, commercial and financial policy gates are approved.
3. Treat provider `accepted` as acceptance only; preserve uncertain outcomes and reconcile before retry/release.
4. Do not enable simulated template/sender verification as production evidence.
5. Run one explicitly authorized test communication only after the relevant provider and recipient are provisioned and approved; no such test was performed during COM-BE-25.

The current audit is in [`features/com-be-25-final-backend-integration-verification.md`](features/com-be-25-final-backend-integration-verification.md).
