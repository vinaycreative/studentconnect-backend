# COM-BE-14 — WhatsApp Integration — Meta & MSG91

- **Status:** Provider configuration and adapter foundation implemented locally; real dispatch remains disabled.
- **Branch:** `feat/com-be-14-whatsapp-meta-msg91` (from `features/notification-module`)
- **Depends on:** COM-BE-01 through COM-BE-13
- **API contract:** [`docs/api/communication-whatsapp.md`](../api/communication-whatsapp.md)

## Implementation

Reuses the COM-BE-06 provider configuration and encrypted credential service, COM-BE-07 sender identities, COM-BE-08 immutable templates and exact-scope approvals, COM-BE-13 phone normalization, and COM-BE-11 delivery outcome contract. Existing provider configuration and approval tables already admit `meta_cloud`/`msg91` on `whatsapp`; no database migration or generated DB type change was required.

- `src/config/meta-cloud.ts` — versioned Graph URL, bounded client and explicit-token Cloud API factory. The default Graph API version is `v27.0`; managed credential references are provisioning-only, and runtime credentials still come from encrypted provider configuration.
- `src/config/msg91.ts` — adds MSG91's documented WhatsApp template endpoint to the existing explicit-auth-key client.
- `src/modules/communication/providers/registry.ts` — validates Meta WABA/account metadata, MSG91 account/integrated-number metadata, quota fields and credentials independently per channel. Both WhatsApp combinations report `adapter_ready_dispatch_disabled`; SMS remains a distinct provider capability.
- `src/modules/communication/deliveries/whatsapp/` — `MetaCloudWhatsAppAdapter`, `Msg91WhatsAppAdapter`, and provider resolver. Both adapters accept only template sends, reuse normalized E.164 destinations, have bounded HTTP calls, redact provider response bodies, preserve documented IDs, and classify ambiguous timeout/server outcomes as `uncertain`. They make no provider call from simulated delivery.
- `.env.example` / `src/config/env.ts` — optional safe managed Meta provisioning reference; it is never an implicit runtime credential fallback.
- `tests/communication-whatsapp-providers.unit.test.ts` — mocked HTTP request contracts, validation, registration, acceptance IDs, error outcomes and uncertainty.

## Provider contracts and limitations

- Meta sends `POST /{version}/{phone-number-id}/messages` with a Bearer token and approved `template` message. The sender's Meta phone-number ID is an identity reference, not the WABA ID or display phone. Template management uses WABA-scoped template APIs and the `whatsapp_business_management` permission; ordinary delivery only needs the messaging capability. No onboarding, phone registration, template creation, or real credential verification is performed here.
- MSG91 sends the documented v5 WhatsApp template bulk request using `authkey`, `integrated_number`, `content_type: template`, and `payload.template`. The returned `request_id` is request-scoped, not proof of a unique recipient delivery or confirmed delivery. MSG91 integration authorization is separate from its SMS authorization.
- Existing schema stores exact provider-scoped approval records, but the current public API can create an unsubmitted record and simulate outcomes only. There is no production path to apply evidence from provider-admin review or synchronize provider status. Provider categories, statuses, account scope and language must come from verified provider evidence; simulated approvals remain simulated.
- Adapter contexts require provider template name, exact language, sender reference and provider component parameters. Existing rendering and request contracts do not yet produce those provider-specific component parameters from every logical WhatsApp template/button variant. Unsupported or unavailable mappings must fail closed.
- Communication requests already authorize institute-owned attachments, and the academic file service can read private file objects or issue short-lived signed URLs. `src/modules/communication/deliveries/whatsapp/media.ts` reuses those checks: the file must be attached to the same non-cancelled request, belong to the institute, be available, and match the supported MIME/size rules. It does not accept arbitrary URLs. The helper is not yet called by either provider adapter; provider media component mapping/upload still needs to be connected.
- The current worker deliberately uses the simulated adapter and COM-BE-11's real-dispatch billing guard rejects real execution. Adapter registration is internal and does not make any external send reachable through API or worker paths. Delivery callbacks/reconciliation remain COM-BE-15.
- Provider acceptance is not delivery. Meta's returned message ID is recipient-message scoped; MSG91 exposes a request ID for this bulk endpoint. Neither adapter claims provider idempotency, and uncertain outcomes cannot be blindly retried or failed over.

## Official references reviewed

- [Meta WhatsApp Cloud API overview](https://developers.facebook.com/documentation/business-messaging/whatsapp/overview)
- [Meta send message API](https://developers.facebook.com/documentation/business-messaging/whatsapp/reference/whatsapp-business-phone-number/message-api)
- [Meta WABA message templates API](https://developers.facebook.com/docs/graph-api/reference/whats-app-business-account/message_templates)
- [Meta Graph API changelog](https://developers.facebook.com/docs/graph-api/changelog/v27.0)
- [MSG91 WhatsApp API index](https://docs.msg91.com/whatsapp)
- [MSG91 send WhatsApp template](https://docs.msg91.com/en/whatsapp/template-bulk)
- [MSG91 create WhatsApp template](https://docs.msg91.com/en/whatsapp/create-whatsapp-template/create-template)

Meta template categories are provider-assigned (`UTILITY`, `AUTHENTICATION`, `MARKETING`). MSG91's documented send endpoint requires a pre-existing template associated with its integrated number. Customer service window evidence is not collected by StudentConnect; free-form sends remain unsupported and all outbound activity requires approved templates and WhatsApp-specific consent.

## Verification

`npm run lint`, `npm run typecheck`, `npm run build`, and `npx vitest run tests/communication-*.test.ts` pass (23 files, 86 tests). WhatsApp provider tests use mocked fetch. No provider account, real message, remote migration, or database reset was used. End-to-end worker/provider mapping and the full COM-BE-14 acceptance checklist remain incomplete as documented above.

## Remaining prerequisites

- Provider-specific parameter mapping and adapter integration for the safe media helper.
- An approved production path for applying provider-admin approval evidence and remote template status synchronization.
- COM-BE-15 webhook verification and delivery reconciliation.
- COM-BE-16/17 pricing, entitlement and reservation safeguards before real dispatch.
- Provider account onboarding, Meta system-user credential provisioning, authorized WABA/number associations, MSG91 WhatsApp enablement, real provider approval evidence, production consent/compliance policy and monitored provider limits.
