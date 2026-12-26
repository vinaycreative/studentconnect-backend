# WhatsApp Provider Adapter Contract

WhatsApp uses the centralized communication request and delivery APIs. There is no public provider proxy or separate WhatsApp send route. Real provider dispatch remains blocked by the delivery execution guard; local request processing is simulated.

## Providers and configuration

| Channel | Provider | Ownership | Non-secret configuration | Encrypted credential |
|---|---|---|---|---|
| `whatsapp` | `meta_cloud` | managed, institute | WABA ID, optional account reference and configured limits; Graph API defaults to `v27.0` | `access_token` (optional `app_secret` retained for future callback verification) |
| `whatsapp` | `msg91` | managed, institute | optional account reference, integrated number and configured limits | `auth_key` |

Provider config APIs continue to omit credentials. Runtime secrets are decrypted only by authorized internal execution. The sender identity remains scoped to its provider config: Meta phone-number ID is stored as its provider identity reference, and the human-readable sender number remains E.164. MSG91's integrated sender number is distinct from its account reference. SMS and WhatsApp use distinct `(channel, provider)` records and capabilities.

## Template and recipient rules

- Outbound WhatsApp is template-only. The exact provider config, provider account, sender, logical template version, provider template reference, language, category, and component structure must match an existing approved COM-BE-08 record.
- Provider categories/statuses are not inferred. Meta uses its approved template category/status; MSG91 requires a template already associated with the integrated number. Approval through one provider/account/language never authorizes another.
- Existing phone normalization and WhatsApp-specific consent/eligibility are authoritative. SMS consent does not grant WhatsApp consent. StudentConnect does not collect customer-service-window evidence, so free-form messages are disabled.
- Existing approved logical template content supports text header/body/footer and quick-reply/URL button definitions. Provider parameter mapping is required. The current approval API supports draft approval records and simulation only; production approval evidence and remote template submission/status synchronization are unavailable until their approved contracts exist. The private media helper validates same-institute request attachments and can read or sign files; provider component mapping/upload is not yet wired to it.

## Adapter outcomes

Meta uses `POST https://graph.facebook.com/{version}/{phone_number_id}/messages` with Bearer auth and a template payload. MSG91 uses `POST https://control.msg91.com/api/v5/whatsapp/whatsapp-outbound-message/bulk/` with `authkey` and MSG91's `integrated_number` / template payload. Both have bounded timeouts and no assumed provider idempotency. Meta message IDs are per message; MSG91 request IDs are request scoped. `accepted` means provider acceptance only. Timeouts, missing acceptance IDs and ambiguous server errors become `uncertain`; no blind retry or automatic provider failover is allowed.

Provider response bodies and credentials are never persisted as raw metadata. Rate-limit retry timing is honored only when the response provides `Retry-After`. Other account-specific limits remain operator configured, not hard-coded.

## Production status

Provider adapters have mocked unit coverage only. The worker still selects the simulated adapter, and the billing/dispatch guard denies all real WhatsApp sends. Simulated verification cannot authorize production sends. No provider balance, communication credit, allowance or ledger is affected by simulation.
