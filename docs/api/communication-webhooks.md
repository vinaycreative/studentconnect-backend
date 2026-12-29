# Communication Provider Webhooks API

Provider callbacks are mounted under `/v1/webhooks/communication`. They do not use CRM authentication; each route requires its provider-specific authentication and an active, non-simulated provider configuration. Raw JSON bytes are verified before parsing. Requests are limited to 256 KB.

## Endpoints

| Method and path | Provider | Authentication |
| --- | --- | --- |
| `POST /resend/:providerConfigId` | Resend email | `svix-id`, `svix-timestamp`, `svix-signature`; exact raw body and timestamp are verified using the encrypted `webhook_signing_secret` |
| `GET /meta/whatsapp/:providerConfigId` | Meta WhatsApp | `hub.mode=subscribe`, matching `hub.verify_token`, and `hub.challenge`; returns the challenge as text |
| `POST /meta/whatsapp/:providerConfigId` | Meta WhatsApp | `X-Hub-Signature-256` HMAC over exact raw body with encrypted `app_secret`; WABA and phone number IDs are checked against configured account/senders |
| `POST /msg91/sms/:providerConfigId` | MSG91 SMS | `x-studentconnect-webhook-secret` matching encrypted `webhook_secret`; sender identity is checked |
| `POST /msg91/whatsapp/:providerConfigId` | MSG91 WhatsApp | Same MSG91 custom header and sender identity validation |

Successful callback response is `200 { "received": true }`. Invalid credentials return 401; unavailable configuration returns a generic authentication failure; invalid account/sender returns 403; malformed payload returns 400. Unsupported methods return 405. No raw payload, destination, message body, or secret is returned.

## Processing and data safety

Verified events are inserted through a service-only database function, with a shared outbox event created in the same transaction. Provider event identity is unique within a provider configuration. Provider retries are idempotent; conflicting content for the same identity is rejected. The event table stores a payload digest and normalized allowlisted fields rather than the raw callback body.

Events are handled by the existing communication worker. Unknown or ambiguous delivery correlations remain unmatched; delivery status is not changed unless a unique provider/account/channel/message/request and recipient match is found. For managed Resend email, the request includes a `studentconnect_delivery_id` tag, which Resend returns in webhook data. The worker uses that UUID only with an exact provider configuration and recipient match to persist the provider message ID before normal event reconciliation. Verified `email.sent`, `email.delivered`, `email.delivery_delayed`, `email.bounced` and `email.complained` events establish acceptance for COM-BE-17 settlement. `email.failed` and `email.suppressed` do not by themselves settle; generic failure evidence does not authorize release. Out-of-order or unmatched events cannot mutate accounting. Duplicate accepted events reuse the same idempotent reservation settlement. Bounces and complaints after acceptance do not reverse the charge.

For WhatsApp, `read` advances delivery to delivered and records `read_at`; older status callbacks cannot regress delivered state. Existing Meta billing evidence remains independent from the Resend acceptance policy.

## Provider setup

The route path includes the provider config UUID. Configure callback URLs on the provider dashboard with HTTPS. Resend signing secrets and Meta/MSG91 callback credentials must be stored through encrypted provider configuration. For MSG91, configure the documented custom header name/value in the new webhook setup. Simulated configs cannot receive webhook events.

Provider documentation:

- [Resend webhook introduction](https://resend.com/docs/webhooks/introduction)
- [Resend webhook retries](https://resend.com/docs/webhooks/retries-and-replays)
- [Resend email tags included in webhook events](https://resend.com/changelog/tags-for-batch-and-scheduled-emails)
- [Meta Graph API webhooks setup](https://developers.facebook.com/docs/graph-api/webhooks/getting-started)
- [MSG91 SMS delivery reports](https://msg91.com/help/webhook-new/how-to-receive-sms-delivery-reports-via-webhook-new)
- [MSG91 WhatsApp delivery reports](https://msg91.com/help/webhook-new/how-to-receive-whatsapp-delivery-reports-via-webhook-new)

The provider routes have not been verified against production provider accounts. Status lookup is not integrated. SMTP provides no shared delivery callback contract.
