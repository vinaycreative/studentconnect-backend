# COM-BE-34 — Category-Based Communication & Channel Preferences

## Overview

Extends the existing `public.communication_settings` model with backward-compatible category-level channel preferences (`category_channels`) across all 9 canonical business categories (`announcement`, `enquiry`, `student`, `fees`, `attendance`, `academic`, `exam`, `website`, `communication`) and all 4 channels (`in_app`, `email`, `sms`, `whatsapp`).

No new tables, settings modules, or per-category endpoints were introduced. Existing institutes without a saved `communication_settings` row continue receiving defaults dynamically without DB writes or backfills.

## Policy Precedence

Unified across TypeScript (`policy.ts`, `eligibility.service.ts`, `requests/targeting.ts`, `announcements/audience.service.ts`, `recipients/event-recipients.service.ts`) and PostgreSQL (`private.effective_category_channel_enabled()`, `private.is_in_app_recipient_eligible()`, all 4 SQL notification handlers, and all reminder candidate/revalidation RPCs):

1. Global institute channel enablement (`channels.<ch>`, defaults: `in_app: true`, external: `false`)
2. Business category enablement (`categories.<cat>`, default: `true`)
3. Category-level channel preference (`category_channels.<cat>.<ch>`, unset inherits `channels.<ch>`)
4. Event or reminder policy (`events.<key>` / `reminders.<key>`, cannot bypass layers 1–3)
5. Recipient-specific eligibility & authorization (tenant, active status, linked account, branch access)
6. Personal notification preferences (`notification_preferences.communication_v1`)
7. Guardian communication preferences (`guardians.enabled`, `guardians.targeting`, external-only)
8. Consent & channel-specific opt-out/revocation
9. Provider & sender readiness / template approval
10. Entitlement & billing authorization (`onlySimulated`, `EXTERNAL_POLICY_PENDING`)
11. Quiet hours (external channels only; never `in_app`)

## API Contract Examples

### `GET /v1/institutes/:instituteId/communication/settings` (unconfigured institute)

```json
{
  "data": {
    "version": 0,
    "timezone": "Asia/Kolkata",
    "updated_at": null,
    "updated_by_member_id": null,
    "channels": { "in_app": true, "email": false, "sms": false, "whatsapp": false },
    "categories": {
      "announcement": true,
      "enquiry": true,
      "student": true,
      "fees": true,
      "attendance": true,
      "academic": true,
      "exam": true,
      "website": true,
      "communication": true
    },
    "category_channels": {
      "announcement": { "in_app": true, "email": false, "sms": false, "whatsapp": false },
      "enquiry": { "in_app": true, "email": false, "sms": false, "whatsapp": false },
      "student": { "in_app": true, "email": false, "sms": false, "whatsapp": false },
      "fees": { "in_app": true, "email": false, "sms": false, "whatsapp": false },
      "attendance": { "in_app": true, "email": false, "sms": false, "whatsapp": false },
      "academic": { "in_app": true, "email": false, "sms": false, "whatsapp": false },
      "exam": { "in_app": true, "email": false, "sms": false, "whatsapp": false },
      "website": { "in_app": true, "email": false, "sms": false, "whatsapp": false },
      "communication": { "in_app": true, "email": false, "sms": false, "whatsapp": false }
    },
    "overrides": {
      "category_channels": {},
      "events": {},
      "reminders": {}
    },
    "guardians": { "enabled": false, "targeting": "primary" },
    "quiet_hours": { "enabled": true, "start": "21:00", "end": "08:00" }
  }
}
```

### `PATCH /v1/institutes/:instituteId/communication/settings` (category override + reset)

```json
{
  "expected_version": 1,
  "category_channels": {
    "enquiry": { "in_app": null },
    "fees": { "email": true }
  },
  "events": {
    "enquiry.created": null
  }
}
```

- Setting a `category_channels.<cat>.<ch>` key to `null` removes the explicit override and restores inheritance from `channels.<ch>`.
- Setting an `events.<key>` entry to `null` removes the explicit event override and restores `DEFAULT_EVENT_POLICIES[<key>]`.
- Saving `category_channels.fees.email: true` while global `channels.email: false` persists `overrides.category_channels.fees.email: true`, keeps effective `category_channels.fees.email: false`, and never activates external delivery.

## Database Migrations

- `supabase/migrations/20261228040000_com_be_34_category_channel_preferences.sql`
- `supabase/migrations/20261228041000_com_be_34_category_channels_grant_fix.sql`

## Suppression Reason Addition

Added `CATEGORY_CHANNEL_DISABLED` to `Eligibility['reason']` in `src/modules/communication/settings/eligibility.service.ts`.
SQL reminder revalidation RPCs continue returning `CHANNEL_OR_CATEGORY_DISABLED` for backward compatibility.
