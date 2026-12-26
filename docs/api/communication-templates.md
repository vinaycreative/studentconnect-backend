# Message Templates & Provider Approvals API

Centralized communication template management supports **system templates** (`ownership_model = 'system'`, `institute_id IS NULL`) and **institute-specific customizations** (`ownership_model = 'institute'`), with versioned immutability and provider-scoped approval tracking (`communication_template_approvals`).

Actual remote template submission, approval synchronization, and external message delivery belong to **COM-BE-12–14**. Existing authentication email templates and SMTP auth delivery remain separate and unchanged.

## Channels and content contracts

| Channel | Content fields | Notes |
|---|---|---|
| `in_app` | `title`, `message`, optional `action_data` (`{ resource_type, action: 'view' }`) | Header-injection chars rejected in `title`. |
| `email` | `subject`, `text`, optional `html`, `preheader`, `heading`, `use_layout` (default `true`) | Header-injection chars rejected; unsafe HTML tags (`<script>`, `<iframe>`, etc.), `on*=` handlers, `javascript:` and `data:text/html` rejected. Reuses `renderStudentConnectEmail` layout and `escapeHtml`. |
| `sms` | `body`, optional `variable_mapping` | Placeholder mapping metadata only; billing segment rules belong to COM-BE-13. |
| `whatsapp` | `category` (`utility` \| `authentication` \| `marketing` \| `service`), optional `header`, `body`, optional `footer`, optional `buttons` (max 3), optional `variable_mapping` | Structured template components only; arbitrary free-form text is rejected. |

Placeholders use `{{variable_name}}` syntax and must exist in the typed `TEMPLATE_VARIABLES` registry (`GET .../variables`) and in the template's allowed `variable_schema` and channel list. Unknown, disallowed, or malformed placeholders are rejected.

## Versioning and immutability

- New system templates and customizations start as `status = 'draft'`, `version_number = 1`.
- Activating a version via `POST /:id/activate` uses `service_activate_template_version(p_template_id, p_expected_revision)` (`service_role` only), disables the previously active version in the same `(ownership_model, institute_id, template_key, channel, language)` scope, and locks the activated row.
- Trigger `private.protect_communication_template()` permanently prevents mutating `ownership_model`, `institute_id`, `template_key`, `event_type`, `category`, `channel`, `language`, `subject`, `content`, `variable_schema`, `mandatory_variables`, `version_number`, `system_template_id`, and `activated_at` once a template has been activated, and forbids `DELETE` on activated templates.
- Editing an active template requires creating a new version (`POST /:id/versions`). New versions **never** inherit provider approvals from prior versions.

## Provider approvals

Approvals (`communication_template_approvals`) are bound to the exact `(template_id, provider_config_id, language, sender_identity_id)` scope.

- Lifecycle states: `not_submitted`, `pending_approval`, `approved`, `rejected`, `paused`, `revoked`.
- Ordinary template updates cannot set approval status.
- `service_apply_template_approval(...)` (`service_role` only) is the sole approval state transition boundary.
- Simulated approvals (`is_simulated = true`, `approval_mode = 'simulated'`) are allowed **only** outside production and remain distinct from `remote` approvals.
- `smtp` and `ses` email providers and `in_app` do not require external content template approval (sender verification remains separate). `msg91` SMS and `meta_cloud`/`msg91` WhatsApp require an exact-scope `approved` record.

## Platform APIs (`/v1/platform/communication/templates`)

Read operations accept `communication.platform.read` or `communication.templates.manage`; mutations require `communication.templates.manage`.

Requires `requirePlatformAuth` and `requirePlatformPermission('communication.templates.manage')`.

- `GET /variables` — lists the typed variable registry.
- `GET /` — lists system templates (`template_key`, `category`, `channel`, `language`, `status`, `limit`, `offset`).
- `POST /` — creates a system template draft.
- `GET /:id` — retrieves a system template.
- `PATCH /:id` — updates a draft system template (`expected_revision`, `name`, `subject`, `content`, `allow_customization`).
- `POST /:id/versions` — creates the next draft version.
- `POST /:id/preview` — renders a preview with sample or validated variables (`{ variables?, timezone? }`). Informational only; no side effects.
- `POST /:id/activate` — activates a draft version (`{ expected_revision }`).
- `POST /:id/archive` — archives a template version.
- `GET /approvals` — lists managed template approvals (optional `template_id` query).
- `POST /approvals` — creates a managed approval record (`not_submitted`).
- `POST /approvals/:approvalId/simulate-outcome` — applies a **simulated** approval outcome (`pending_approval` \| `approved` \| `rejected` \| `paused` \| `revoked`) for simulated records outside production.

## Institute APIs (`/v1/institutes/:instituteId/communication/templates`)

Requires `communication.templates.read` (reads/preview) or `communication.templates.manage` (writes).

- `GET /variables` (`read`) — lists the typed variable registry.
- `GET /` (`read`) — lists available active/draft templates (institute-owned + global system templates).
- `POST /customize` (`manage`) — creates an institute-specific draft from a customizable system template (`{ system_template_id, language?, name?, subject?, content }`). Rejects protected `allow_customization = false` templates and missing mandatory variables.
- `GET /:id` (`read`) — retrieves an institute-owned or system template.
- `PATCH /:id` (`manage`) — updates an institute-owned draft (`expected_revision`). System templates return `403`.
- `POST /:id/versions` (`manage`) — creates the next draft version of an institute template.
- `POST /:id/preview` (`read`) — renders a preview safely without side effects.
- `POST /:id/activate` (`manage`) — activates an institute draft version (`{ expected_revision }`).
- `POST /:id/archive` (`manage`) — archives an institute template version.
- `POST /restore-default` (`manage`) — disables active institute overrides for `{ template_key, channel, language }` so resolution falls back to the system template.
- `GET /approvals` (`read`) — lists institute template approvals (optional `template_id` query).
- `POST /approvals` (`manage`) — creates an institute approval record (`not_submitted`).
- `POST /approvals/:approvalId/simulate-outcome` (`manage`) — applies a **simulated** approval outcome outside production.

## Internal template resolver

`resolveTemplate(...)` in `src/modules/communication/templates/resolver.service.ts` resolves deterministically with precedence:
1. Active institute-specific template in the requested language
2. Active system template in the requested language
3. Active `'en'` fallback (when `allowLanguageFallback !== false` and requested language differs from `'en'`)

Returns safe metadata (no credentials) and stable reason codes:
- `RESOLVED`
- `SIMULATED_ONLY` (simulated approval in non-production; `available: false`, `simulated_available: true`)
- `TEMPLATE_NOT_FOUND`
- `TEMPLATE_DISABLED`
- `TEMPLATE_NOT_AUTHORIZED`
- `CHANNEL_MISMATCH`
- `APPROVAL_NOT_FOUND`
- `APPROVAL_PENDING`
- `APPROVAL_REJECTED`
- `APPROVAL_PAUSED`
- `APPROVAL_REVOKED`
