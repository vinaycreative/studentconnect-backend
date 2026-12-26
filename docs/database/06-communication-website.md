# Communication & Website Schema

**Version:** 1.2
**Status:** Approved logical schema; COM-BE-01 and COM-BE-15 provider event/reconciliation physical schema implemented locally
**Tables:** Website logical tables plus Milestone 06 communication structures (see finalization addendum)
**Business requirements:** [Communication](../domains/communication.md), [Website](../domains/website.md)
**Standards:** [Database Standards](./STANDARDS.md)

## Conventions

- All columns are NOT NULL unless marked nullable.
- `PK`: Primary key.
- `FK`: Foreign key.
- `UQ`: Unique constraint.
- Entity IDs use the approved UUID generation mechanism.
- `created_at` and `updated_at` default to `now()` where present.
- Tenant-owned relationships use composite tenant-aware foreign keys.
- Status values use constrained TEXT.
- JSONB structures require validated application contracts.

## Part A — Communication

## Implemented physical schema addendum — COM-BE-15

Migration `20261226270000_com_be_15_provider_webhook_events.sql` creates `communication_provider_events` and adds nullable `read_at` to `institute_notification_deliveries`. Migration `20261226270001_com_be_15_provider_event_reconciliation_safeguards.sql` adds alternate normalized recipient hashes and actor/reason/time evidence for manual reconciliation. Both migrations are applied to the local development database only; no remote database operation was performed.

Provider events are unique by `(provider_config_id, event_key)`, tied to the authenticated provider configuration, and can remain platform-scoped while unmatched. The tenant-aware delivery and attempt foreign keys are populated only after unique correlation. RLS is enabled and direct client access is revoked; service-only security-definer functions validate configuration, persist normalized evidence and enqueue the worker event transactionally. Recipient values and raw callbacks are not persisted; only a SHA-256 raw-body digest and a SHA-256 normalized destination match key are kept. `safe_payload` and `billing_evidence` have object/size constraints.

`service_ingest_communication_provider_event` deduplicates callback retries and atomically inserts the shared outbox event. `service_apply_communication_provider_event` correlates provider/account/channel and message/request identifiers, plus destination hash when present, and applies monotonic status transitions. `service_requeue_provider_events_for_delivery` permits authorized recovery only for uncertain deliveries with an active institute member and recorded reason. Complaint/bounce evidence is preserved without suppression side effects because a tenant-safe suppression schema/service is not approved yet. Provider status lookup is not integrated. See [COM-BE-15 feature record](../features/com-be-15-provider-webhooks-reconciliation.md).

## 1. institute_announcements

Manual announcements created by authorized institute members.

| Column       | Type        | Constraint / Default      |
| ------------ | ----------- | ------------------------- |
| id           | UUID        | PK                        |
| institute_id | UUID        | FK → institutes.id        |
| title        | TEXT        |                           |
| content      | TEXT        |                           |
| attachments  | JSONB       | Default: []               |
| priority     | TEXT        | Default: normal           |
| channels     | JSONB       |                           |
| status       | TEXT        | Default: draft            |
| scheduled_at | TIMESTAMPTZ | Nullable                  |
| published_at | TIMESTAMPTZ | Nullable                  |
| expires_at   | TIMESTAMPTZ | Nullable                  |
| created_by   | UUID        | FK → institute_members.id |
| created_at   | TIMESTAMPTZ |                           |
| updated_at   | TIMESTAMPTZ |                           |

**Statuses:** `draft`, `scheduled`, `published`, `cancelled`, `archived`.

**Priorities:** `normal`, `important`.

**Channels:** `in_app`, `email`; extended channels require approved implementation.

**Constraints:**

- UQ `(institute_id, id)`.
- Responsible member must belong to the same institute.
- Scheduled announcements require `scheduled_at`.
- Published announcements require `published_at`.
- Expiration must follow the applicable publication time.
- Publication requires at least one valid audience target.
- Selected channels must be enabled and entitled.
- Attachments must reference eligible tenant-owned files.
- Published announcements must preserve historical recipient and delivery information.
- Cancelling an announcement must not erase completed delivery history.

**JSONB responsibilities:**

- `attachments`: validated shared file references.
- `channels`: deduplicated list of supported communication channels.

**Indexes:**

- `(institute_id, status, created_at)`
- `(institute_id, published_at)`
- `(institute_id, created_by)`
- `(status, scheduled_at)` for scheduled publication.

One announcement may produce multiple recipient-specific notifications.

## 2. institute_announcement_targets

Explicit audience relationships for institute announcements.

| Column          | Type        | Constraint                           |
| --------------- | ----------- | ------------------------------------ |
| id              | UUID        | PK                                   |
| institute_id    | UUID        | FK → institutes.id                   |
| announcement_id | UUID        | FK → institute_announcements.id      |
| audience_type   | TEXT        |                                      |
| branch_id       | UUID        | Nullable, FK → institute_branches.id |
| course_id       | UUID        | Nullable, FK → academic_courses.id   |
| batch_id        | UUID        | Nullable, FK → academic_batches.id   |
| student_id      | UUID        | Nullable, FK → students.id           |
| member_id       | UUID        | Nullable, FK → institute_members.id  |
| created_at      | TIMESTAMPTZ | Default: now()                       |

### Audience configuration

| Audience type   | Required reference |
| --------------- | ------------------ |
| all_students    | None               |
| all_staff       | None               |
| all_members     | None               |
| branch_students | branch_id          |
| branch_staff    | branch_id          |
| course          | course_id          |
| batch           | batch_id           |
| student         | student_id         |
| member          | member_id          |

`all_members` represents the complete eligible institute audience, including students and staff.

**Constraints:**

- UQ `(institute_id, id)`.
- All related entities must belong to the same institute.
- Only the reference applicable to the audience type may be populated.
- Institute-wide audience types must have all target references null.
- Prevent duplicate audience targets using null-aware uniqueness constraints.
- Target creation requires appropriate institute and branch authorization.
- Academic audiences must resolve through applicable enrollment and batch participation.
- Published audience definitions must not silently modify historical recipient eligibility.

**Indexes:**

- `(institute_id, announcement_id)`
- `(institute_id, branch_id)`
- `(institute_id, course_id)`
- `(institute_id, batch_id)`
- `(institute_id, student_id)`
- `(institute_id, member_id)`

Resolve recipients at publication time and deduplicate overlapping audiences.

## 3. institute_notifications

Recipient-specific notifications originating from announcements or automated business events.

| Column            | Type        | Constraint / Default                      |
| ----------------- | ----------- | ----------------------------------------- |
| id                | UUID        | PK                                        |
| institute_id      | UUID        | FK → institutes.id                        |
| announcement_id   | UUID        | Nullable, FK → institute_announcements.id |
| student_id        | UUID        | Nullable, FK → students.id                |
| member_id         | UUID        | Nullable, FK → institute_members.id       |
| notification_type | TEXT        |                                           |
| title             | TEXT        |                                           |
| message           | TEXT        |                                           |
| event_key         | TEXT        |                                           |
| action_data       | JSONB       | Default: {}                               |
| read_at           | TIMESTAMPTZ | Nullable                                  |
| created_at        | TIMESTAMPTZ |                                           |
| expires_at        | TIMESTAMPTZ | Nullable                                  |

**Constraints:**

- UQ `(institute_id, id)`.
- Exactly one of `student_id` or `member_id` must be populated.
- All related entities must belong to the same institute.
- Announcement association is optional for automated notifications.
- Event keys must remain stable across processing retries.
- Prevent duplicate notifications for the same recipient and event.
- Expiration must follow creation time.
- Navigation context must reference authorized application resources.
- Notification records must remain isolated between institute profiles.

**Uniqueness:**

- Partial UQ `(institute_id, student_id, event_key)` WHERE `student_id IS NOT NULL`.
- Partial UQ `(institute_id, member_id, event_key)` WHERE `member_id IS NOT NULL`.

### Notification types

Examples:

- `announcement`
- `admission_confirmed`
- `payment_recorded`
- `receipt_available`
- `fee_due`
- `fee_overdue`
- `student_absent`
- `lecture_rescheduled`
- `lecture_cancelled`
- `material_published`
- `assignment_published`
- `assignment_due`
- `exam_scheduled`
- `results_published`

Notification types must correspond to approved business events.

### Navigation context

Illustrative `action_data`:

```json
{
  "resource_type": "fee_agreement",
  "resource_id": "RESOURCE_UUID",
  "action": "view"
}
```

Navigation references do not independently grant resource access.

### Read status

- Unread: `read_at IS NULL`.
- Read: `read_at IS NOT NULL`.

Do not maintain a separate read-status boolean.

**Indexes:**

- `(institute_id, student_id, created_at)`
- `(institute_id, member_id, created_at)`
- `(institute_id, announcement_id)`
- Recipient-specific partial indexes for unread notifications.

Recipient notifications preserve the resolved audience of published announcements.

## 4. institute_notification_deliveries

External communication deliveries associated with recipient notifications.

| Column              | Type        | Constraint / Default            |
| ------------------- | ----------- | ------------------------------- |
| id                  | UUID        | PK                              |
| institute_id        | UUID        | FK → institutes.id              |
| notification_id     | UUID        | FK → institute_notifications.id |
| channel             | TEXT        |                                 |
| recipient_type      | TEXT        |                                 |
| recipient_address   | TEXT        |                                 |
| provider            | TEXT        |                                 |
| provider_message_id | TEXT        | Nullable                        |
| status              | TEXT        | Default: pending                |
| attempt_count       | INTEGER     | Default: 0                      |
| last_error          | TEXT        | Nullable                        |
| next_retry_at       | TIMESTAMPTZ | Nullable                        |
| sent_at             | TIMESTAMPTZ | Nullable                        |
| delivered_at        | TIMESTAMPTZ | Nullable                        |
| created_at          | TIMESTAMPTZ |                                 |
| updated_at          | TIMESTAMPTZ |                                 |

**Channels:** `email`; extended channels include `sms`, `whatsapp`, `push`.

**Recipient types:** `student`, `guardian`, `member`.

**Statuses:** `pending`, `processing`, `sent`, `delivered`, `failed`, `cancelled`.

**Constraints:**

- UQ `(institute_id, id)`.
- Notification must belong to the specified institute.
- Recipient type must be compatible with the notification recipient.
- Recipient address must match the applicable channel format.
- UQ `(notification_id, channel, recipient_address)` using normalized destination values.
- `attempt_count >= 0`.
- Sent deliveries require `sent_at`.
- Delivered deliveries require `delivered_at`.
- Delivery timestamps must follow their applicable lifecycle.
- Retry processing must not create duplicate logical deliveries.
- Preserve the original recipient address after contact information changes.
- Do not expose sensitive provider credentials or unnecessary personal information in error messages.

### Delivery behavior

- One notification may produce multiple external deliveries.
- Guardian deliveries use authorized contact information from the student profile.
- In-app notification visibility is managed by `institute_notifications`.
- External delivery failure does not invalidate the recipient notification.
- Delivery confirmation depends on provider capabilities.
- Retry metadata represents the current delivery attempt state rather than a separate attempt history.
- Provider-side idempotency or equivalent reconciliation must be used where supported.

**Indexes:**

- `(institute_id, notification_id)`
- `(institute_id, status, created_at)`
- `(status, next_retry_at)`
- `(provider, provider_message_id)`

## 5. Communication Configuration

Reuse existing configuration fields rather than introducing additional tables.

### Institute configuration

`institutes.settings.communication`

Responsibilities:

- Enabled communication channels.
- Notification category configuration.
- Reminder schedules.
- Guardian communication settings.

### Recipient preferences

- `students.notification_preferences`
- `institute_members.notification_preferences`

Responsibilities:

- Optional notification categories.
- Channel preferences.
- Applicable guardian communication preferences.

Effective communication eligibility must consider institute configuration, subscription entitlements, recipient preferences and approved essential-notice policies.

Provider credentials must remain in protected infrastructure configuration.

## 6. Communication Transactional Invariants

### Announcement publication

- Validate announcement state, content, attachments and audience.
- Resolve eligible recipients at publication time.
- Deduplicate overlapping audiences.
- Establish publication state and durable processing information.
- Generate recipient notifications idempotently.
- Preserve the resolved publication audience across processing retries.
- Create applicable external delivery records.
- Process external communication outside the publication transaction.

For large audiences, the publication strategy must preserve consistent recipient snapshots without requiring an unnecessarily large transaction.

### Automated notifications

- Record originating business events transactionally.
- Generate stable event keys.
- Resolve applicable recipients.
- Enforce recipient and event uniqueness.
- Create eligible external deliveries.
- Prevent retries from duplicating notifications.

### Reminder processing

- Evaluate authoritative business state before creating reminders.
- Revalidate pending reminders before external delivery.
- Suppress satisfied or superseded fee obligations.
- Suppress obsolete academic reminders.
- Apply configured preferences, frequency limits and entitlements.

### External delivery processing

- Claim eligible delivery records safely.
- Prevent concurrent workers from processing the same delivery unnecessarily.
- Update delivery and retry state consistently.
- Handle duplicate provider callbacks idempotently.
- Reconcile uncertain delivery outcomes where supported.

## Part B — Website

## WEB-BE-13 restricted preview sessions

`website_preview_sessions` stores only SHA-256 hashes for 256-bit one-use launch tickets and 256-bit preview credentials. Each row is tenant-bound to one website and member, and references the originating CRM authentication session. Launch tickets expire after 120 seconds; a service-role-only atomic RPC consumes one ticket and writes a credential hash with a fixed 10-minute expiry. RLS is enabled with no `anon` or `authenticated` access; backend service role is the only table/RPC caller.

Indexes support ticket/session expiration lookups, institute-scoped cleanup, and unique ticket/credential hashes. Cleanup occurs opportunistically when a new preview ticket is issued, removing rows expired or revoked for more than one day; no background service is required. Expired sessions are still denied immediately by timestamps even before cleanup.

## 7. institute_websites

Institute-specific website configuration and publication state.

| Column                  | Type        | Constraint / Default      |
| ----------------------- | ----------- | ------------------------- |
| id                 | UUID        | PK                           |
| institute_id       | UUID        | FK → institutes.id, UQ       |
| slug               | TEXT        | Globally unique, normalized  |
| status             | TEXT        | draft / published / unpublished |
| draft_config       | JSONB       | Required                      |
| published_config   | JSONB       | Nullable                      |
| draft_revision     | INTEGER     | Positive, default 1           |
| published_revision| INTEGER     | Nullable, positive            |
| first_published_at | TIMESTAMPTZ | Nullable, immutable once set  |
| published_at       | TIMESTAMPTZ | Nullable                      |
| unpublished_at     | TIMESTAMPTZ | Nullable                      |
| created_by         | UUID        | Nullable institute member     |
| updated_by         | UUID        | Nullable institute member     |
| created_at         | TIMESTAMPTZ | Default now()                 |
| updated_at         | TIMESTAMPTZ | Default now(), maintained     |

Implemented by migration `20261223120001_web_be_01_website_foundation.sql` (WEB-BE-01). The table is RLS protected by `website.read` and `website.manage` permissions. Website configuration is versioned JSONB; initial configuration uses schema version 1 and template `modern`.

**Constraints:**

- UQ `(institute_id, id)`.
- Exactly one logical website per institute.
- Website slug is 3–63 lowercase alphanumeric/hyphen characters, begins and ends alphanumeric, and is globally unique.
- A website slug cannot change after `first_published_at` is set; publication history cannot be cleared.
- Published websites require `published_config`, `published_revision`, `first_published_at` and `published_at`.
- Publication requires an eligible active primary domain.
- Draft configuration changes must not modify the live website.
- Subscription restrictions must not delete website content.

`draft_config` is initialized with safe institute identity/contact and branding defaults. Full configuration shape and editing belongs to WEB-BE-02; WEB-BE-10 completes the SEO keys inside this existing JSONB rather than adding SEO tables. `published_config` remains null on initialization. Global and page SEO configuration is part of the published snapshot and becomes public only after the existing revision-checked publish operation. New/default normalized configuration uses `indexing_enabled: true`; fields are bounded plain text, and image references resolve through same-website `website_assets` classified `social_share` or `marketing`. Canonicals are derived dynamically from the effective primary domain and fixed routes, not persisted.

**Indexes:**

- `(status)`
- `(institute_id, status)`

Templates remain application-managed. Do not introduce an independent template table without approval.

### WEB-BE-03 relational public profiles

The following website-specific draft profile entities reuse existing operational records. They are RLS-protected and include `institute_id` for composite tenant-aware foreign keys.

#### `website_courses`

Stores website/academic course relationship, website-local slug, short and long marketing descriptions, eligibility, JSONB highlights, nullable deferred `cover_asset_id`, independent `price_display_mode` (`hidden`, `starting_from`, `fixed`) and `display_price`, JSONB SEO (`title`, `description`, optional `social_image_asset_id`), hidden-by-default `is_visible`, ordering and timestamps. Unique `(website_id, course_id)` and `(website_id, slug)`. Marketing pricing is never sourced from `academic_courses.base_fee`.

#### `website_faculty`

Stores website/professor relationship, approved public display fields, JSONB specializations, nullable experience, biography, deferred nullable photo asset, server-managed consent confirmation/actor/withdrawal, hidden-by-default visibility, order, `removed_at` and timestamps. Unique `(website_id, professor_id)`. Visible profiles require current confirmation and no withdrawal. Removal is soft so consent evidence remains.

#### `website_branches`

Stores website/operational branch relationship, public description/contact/WhatsApp, structured JSONB hours, optional map URL, deferred nullable cover asset, hidden-by-default visibility, order and timestamps. Unique `(website_id, branch_id)`.

All three enforce composite same-institute FKs to `institute_websites` and the corresponding operational table. WEB-BE-04 adds same-website composite asset FKs for the nullable course cover, faculty photo and branch cover IDs. Profile deletion checks section references while locking the website and increments `draft_revision`; selected profiles must first be removed from draft configuration.

### WEB-BE-04 website media

`website_assets` belongs to one institute website and references one same-institute `shared_files` row plus its creator member. Unique `(website_id,file_id)` prevents duplicate registration. Asset classifications are `logo`, `favicon`, `hero`, `section_image`, `course_cover`, `faculty_photo`, `branch_cover`, `social_share` and `marketing`. Lifecycle states are `available` and `revoked`; `revoked_at` must match the revoked state. Composite `(institute_id,website_id,id)` uniqueness supports same-website profile FKs.

Course cover, faculty photo and branch cover references use composite foreign keys to the asset's same website. Database triggers reject unavailable or incompatible assets. JSONB configuration references are validated on the API before revision-checked writes. `remove_website_asset` locks the website and profile asset record, prevents ordinary removal of referenced content, permits explicit revocation, and advances the draft revision. Revocation keeps the asset and private file metadata for history and does not delete shared storage bytes.

Website files reuse `shared_files` with `storage_provider='supabase-storage'`, private visibility and server-generated `{institute}/{website}/{file}` keys. Bytes use the private `website-media-private` bucket (10 MiB limit; JPEG/PNG/WebP). A restrictive Storage policy blocks direct anon/authenticated access. Only backend service-role uploads and short-lived authenticated preview URLs are used. Public media delivery remains disabled; `private.website_asset_publicly_eligible` is service-role-only and checks published references, current asset/file status, operational eligibility and faculty consent.

## 8. website_domains (WEB-BE-07)

`website_domains` stores custom hostname connection requests only. The production default `{slug}.studentconnect.com` hostname is derived from `institute_websites.slug` and never has a row. The earlier nested `{slug}.web.studentconnect.com` architecture is superseded for newly generated hosts. The earlier proposal in this document named `institute_website_domains` and mixed default/custom records; it was not implemented and is superseded by this approved table.

| Column | Type | Constraint / Default |
| --- | --- | --- |
| id | UUID | PK |
| website_id | UUID | FK → institute_websites.id, RESTRICT |
| hostname | TEXT | Lowercase ASCII normalized hostname |
| registrable_domain | TEXT | Public-suffix-aware connection-pair grouping key |
| status | TEXT | `pending_verification` by default |
| is_primary | BOOLEAN | Default false |
| verification_token | TEXT | Server generated; globally unique while present; cleared on disconnect |
| ownership_verified_at | TIMESTAMPTZ | Server controlled |
| routing_verified_at | TIMESTAMPTZ | Server controlled |
| ssl_ready_at | TIMESTAMPTZ | Server controlled |
| provider_domain_id | TEXT | Vercel project-domain `name`; not exposed publicly |
| provider_verification | JSONB | Provider TXT challenge array; default `[]` |
| provider_dns_instructions | JSONB | Normalized provider DNS instructions; default `[]` |
| provider_verified_at | TIMESTAMPTZ | Server controlled |
| provider_operation_id | UUID | Connection generation for stale-result protection |
| provider_operation_pending | BOOLEAN | Default false; provider mutation may be uncertain/in flight |
| provider_cleanup_pending | BOOLEAN | Default false; keeps hostname reserved until provider removal completes |
| last_checked_at | TIMESTAMPTZ | Nullable |
| error_code | TEXT | Sanitized provider error key |
| created_at / updated_at | TIMESTAMPTZ | Defaults now() |

Lifecycle values are `pending_verification`, `pending_dns`, `provisioning_ssl`, `active`, `error`, and `disconnected`. An active row requires ownership, routing, and SSL timestamps. Provider and lifecycle fields are server controlled. The service role is the only database role with table access.

Live hostnames are globally unique via a partial unique index that also reserves disconnected rows when provider cleanup is pending. At most one active row may be primary. Website rows are locked in transaction RPCs while registering, selecting a primary or disconnecting. A website accepts one custom hostname or an exact registrable root + `www` pair. Pending claims expire after 30 days when a new request for that exact hostname arrives only if no provider operation/resource exists. Disconnect clears verification state but retains any provider reference for cleanup reconciliation.

Hostnames are lowercase ASCII after IDNA conversion, with one trailing DNS dot removed. URLs, ports, paths, IPs, local/special-use names, malformed labels and configured StudentConnect namespace suffixes are rejected. The PSL parser handles multi-label suffixes. `WEBSITE_BASE_DOMAIN` reserves the public website namespace; `WEBSITE_RESERVED_DOMAINS` is a comma-separated list for CRM, Student Portal, API and other owned platform domains. Website slug validation also reserves `www`, `api`, `crm`, `student`, `admin`, `app`, `auth`, `mail`, `support`, `web`, `status`, `staging`, `dev`, `assets`, `cdn`, and `preview`.

Public resolution uses an explicit `hostname` query parameter and exact indexed lookups; it does not use the request Host or forwarded headers. Default hosts require exactly one valid, non-reserved slug label before the configured base. Custom hosts require an active record with all three readiness timestamps, custom-domain entitlement and WEB-BE-06 availability. Canonical redirect information targets only the server-computed effective primary host. Domain preference is independent of publication snapshots.

### WEB-BE-11 provider reconciliation fields

Migration `20261223120022_web_be_11_vercel_domain_integration.sql` adds narrowly scoped reconciliation data to this existing table: provider challenge JSON array, DNS instruction JSON array, provider verification time, per-claim operation UUID, pending provider operation flag and provider cleanup flag. `provider_domain_id` stores Vercel’s project-domain `name` value; it is not a provider-issued numeric ID. No domain-provider, challenge-history or DNS-record tables are added.

StudentConnect ownership proof is a fresh TXT challenge for each claim at `_studentconnect-verification.<hostname>`. The provider call follows successful exact-value DNS proof. A disconnected row with provider cleanup pending remains protected by the hostname uniqueness index. The existing registration RPC refuses reclaim until cleanup is finished. Disconnect clears serving/readiness immediately and preserves enough provider state to retry project-domain removal. Each new claim rotates its operation UUID; provider results update only the matching connection generation.

Vercel configuration and verification are external evidence and are not auto-refreshed by public resolution or management listing. Explicit verify reads current provider state. `active` requires provider project match, ownership verification, route evidence, and a successful bounded HTTPS/TLS probe. No periodic job or automatic stale-evidence expiry is implemented.

## 9. institute_website_pages

> **Not implemented; historical proposal only.** The shipped website stores fixed pages and sections in validated `institute_websites.draft_config` and its published snapshot. This proposed table is not present in migrations or the database catalog and is superseded by WEB-BE-02/06. Do not use this section as the live schema.

Structured website pages with independent draft and published content.

| Column            | Type        | Constraint / Default                |
| ----------------- | ----------- | ----------------------------------- |
| id                | UUID        | PK                                  |
| institute_id      | UUID        | FK → institutes.id                  |
| website_id        | UUID        | FK → institute_websites.id          |
| page_type         | TEXT        |                                     |
| slug              | TEXT        |                                     |
| title             | TEXT        |                                     |
| draft_content     | JSONB       | Default: {}                         |
| published_content | JSONB       | Nullable                            |
| draft_seo         | JSONB       | Default: {}                         |
| published_seo     | JSONB       | Nullable                            |
| status            | TEXT        | Default: draft                      |
| published_at      | TIMESTAMPTZ | Nullable                            |
| published_by      | UUID        | Nullable, FK → institute_members.id |
| created_by        | UUID        | FK → institute_members.id           |
| created_at        | TIMESTAMPTZ |                                     |
| updated_at        | TIMESTAMPTZ |                                     |

**Proposed page types:** `home`, `general`, `course`, `branch`, `legal`.

**Proposed statuses:** `draft`, `published`, `unpublished`, `archived`.

**Constraints:**

- UQ `(institute_id, id)`.
- Website and responsible members must belong to the same institute.
- UQ `(website_id, slug)` for normalized draft slugs.
- Public route uniqueness must also be enforced independently of draft slug uniqueness.
- Permit only one homepage per website.
- Validate page content against supported template sections.
- Published pages require valid published content, SEO metadata, actor and timestamp.
- Draft changes must not modify public titles, routes or metadata.
- Prevent conflicts with reserved route namespaces and other published pages.
- Referenced academic information must belong to the applicable institute.
- Published content may contain only approved public information.

### Draft content

Illustrative structure:

```json
{
  "sections": [
    {
      "key": "hero",
      "type": "hero",
      "enabled": true,
      "content": {
        "heading": "Welcome to Our Institute",
        "description": "Learn with experienced faculty."
      }
    }
  ]
}
```

Section types and content properties are defined by application-managed templates.

### Published content

The publication snapshot must include:

- Published title.
- Published slug and normalized route.
- Published page type.
- Validated content sections.
- Sanitized public academic information.
- Approved public file references.

Published routing must use the published snapshot, not mutable draft fields.

Enforce uniqueness of published normalized routes using appropriate expression indexes or another approved database-backed mechanism.

### SEO configuration

`draft_seo` and `published_seo` may include:

- Meta title.
- Meta description.
- Open Graph title and description.
- Open Graph image reference.
- Indexing preferences.
- Applicable structured data.

Canonical URLs derive from the primary hostname and published route.

**Indexes:**

- `(institute_id, website_id, status)`
- `(website_id, page_type)`
- `(website_id, published_at)`
- Unique published-route expression index for applicable published pages.

## 10. institute_website_posts

> **Not implemented; historical proposal only.** Blog/article management is out of scope for Milestone 05. This proposed table is not present in migrations or the database catalog and is not part of the approved website API. Do not use this section as the live schema.

Website blog articles and associated publication information.

| Column            | Type        | Constraint / Default           |
| ----------------- | ----------- | ------------------------------ |
| id                | UUID        | PK                             |
| institute_id      | UUID        | FK → institutes.id             |
| website_id        | UUID        | FK → institute_websites.id     |
| slug              | TEXT        |                                |
| title             | TEXT        |                                |
| excerpt           | TEXT        | Nullable                       |
| cover_file_id     | UUID        | Nullable, FK → shared_files.id |
| draft_content     | JSONB       | Default: {}                    |
| published_content | JSONB       | Nullable                       |
| draft_seo         | JSONB       | Default: {}                    |
| published_seo     | JSONB       | Nullable                       |
| category          | TEXT        | Nullable                       |
| tags              | JSONB       | Default: []                    |
| author_member_id  | UUID        | FK → institute_members.id      |
| status            | TEXT        | Default: draft                 |
| scheduled_at      | TIMESTAMPTZ | Nullable                       |
| published_at      | TIMESTAMPTZ | Nullable                       |
| created_at        | TIMESTAMPTZ |                                |
| updated_at        | TIMESTAMPTZ |                                |

**Proposed statuses:** `draft`, `scheduled`, `published`, `unpublished`, `archived`.

**Constraints:**

- UQ `(institute_id, id)`.
- Website, author and optional cover file must belong to the same institute.
- UQ `(website_id, slug)` for normalized draft slugs.
- Published blog slugs must also remain unique within the website.
- Scheduled publication requires `scheduled_at`.
- Published articles require valid publication snapshots and `published_at`.
- Tags must contain normalized, deduplicated values.
- Cover images must be eligible for public publication.
- Draft changes must not alter live article content.
- Blog URLs must not conflict with other reserved or published routes.
- Public author information must exclude private employee and contact information.

### Published article snapshot

`published_content` must preserve:

- Published title and slug.
- Excerpt.
- Approved cover image reference.
- Article content.
- Public author attribution.
- Category and tags.
- Applicable public article metadata.

`published_seo` preserves the approved article-specific SEO configuration.

Blog categories and tags do not require independent tables in the initial architecture.

**Indexes:**

- `(institute_id, website_id, status)`
- `(website_id, published_at)`
- `(website_id, category)`
- `(institute_id, author_member_id)`
- `(status, scheduled_at)`
- Unique published-slug expression index for applicable published posts.

## 11. Website Routing and Publication

Reserved route namespaces:

- `/courses/<slug>`
- `/branches/<slug>`
- `/blog/<slug>`

General pages must not occupy reserved namespaces.

Public routing rules:

- Resolve tenant context from the verified hostname.
- Resolve only eligible published content.
- Use published route information.
- Prevent route collisions between pages and articles.
- Exclude unpublished routes from public discovery.
- Generate canonical URLs using the active primary hostname.
- Generate sitemaps from eligible published routes.

The combination of website identity and normalized public route must remain unique.

Cross-table route uniqueness must be protected through reserved namespaces or another approved concurrency-safe mechanism.

## 12. Website Transactional Invariants

### Website configuration publication

- Validate template compatibility.
- Validate public branding, navigation, footer and SEO configuration.
- Validate applicable public files.
- Establish the complete published configuration snapshot.
- Preserve existing live configuration until publication succeeds.
- Record applicable audit and cache invalidation events.

### Page and article publication

- Validate content, public metadata and normalized routes.
- Validate tenant-owned references and public eligibility.
- Create complete publication snapshots.
- Enforce published-route uniqueness.
- Update publication state atomically.
- Record applicable publication and cache invalidation events.

Scheduled publication must be idempotent and use the approved content selection policy.

### Domain activation

- Validate hostname ownership and uniqueness.
- Verify custom domain ownership.
- Confirm successful HTTPS provisioning.
- Validate subscription entitlement.
- Activate the domain only when all required conditions are satisfied.

### Primary domain change

- Lock the applicable website.
- Validate the replacement domain.
- Update primary domain designation atomically.
- Preserve exactly one eligible primary domain.
- Invalidate affected routing and SEO caches.

### Content withdrawal

- Remove withdrawn content from public eligibility.
- Reconcile navigation and sitemap references.
- Invalidate affected cached content.
- Withdraw sensitive public assets where applicable.
- Preserve required internal history.

### Public enquiry creation

- Resolve institute context from the eligible website.
- Validate published course and branch selections.
- Apply rate limiting and spam protection.
- Create `student_enquiries` and applicable `student_enquiry_courses`.
- Record the website source.
- Record applicable communication events.

Public enquiry submission must not automatically create student profiles, authentication accounts or enrollments.

## 13. Relationship Summary

| Parent                  | Child                             | Cardinality      |
| ----------------------- | --------------------------------- | ---------------- |
| institutes              | institute_announcements           | 1:N              |
| institute_announcements | institute_announcement_targets    | 1:N              |
| institute_announcements | institute_notifications           | 1:N, optional    |
| students                | institute_notifications           | 1:N, conditional |
| institute_members       | institute_notifications           | 1:N, conditional |
| institute_notifications | institute_notification_deliveries | 1:N              |
| institutes              | institute_websites                | 1:0..1           |
| institute_websites      | website_domains                   | 1:N              |
| institute_websites      | website_courses                   | 1:N              |
| institute_websites      | website_faculty                   | 1:N              |
| institute_websites      | website_branches                  | 1:N              |
| institute_websites      | website_assets                    | 1:N              |
| institute_websites      | website_content_revocations       | 1:N              |
| institute_websites      | website_testimonial_consent_events| 1:N              |
| shared_files            | website_assets                    | 1:0..1 per website|

Announcement audience relationships use explicitly typed foreign keys rather than unrestricted polymorphic identifiers.

## 14. Tenant Isolation and Public Access

Website and communication tables are tenant-owned. `website_domains` is isolated through its `website_id` foreign key and service-role-only access.

### Communication

- Enforce tenant-aware composite foreign keys and applicable RLS policies.
- Announcement creation and targeting must respect member permissions and branch scope.
- Students and members may access only their own authorized notifications.
- External delivery destinations and provider metadata require restricted access.
- Guardian communication does not create independent guardian authorization.

### Website administration

- Website management requires applicable institute permissions and entitlements.
- Draft content and domain verification information must remain private.
- Preview access requires authorization.
- File and academic references require tenant ownership validation.

### Public website access

- Resolve tenant context through verified hostname mappings; WEB-BE-07 pending custom claims are never public mappings.
- Expose only approved published snapshots and eligible public assets.
- Do not grant anonymous access to raw tenant business tables.
- Never expose private student, financial, employee or academic records.
- Scope all public caches by website identity and applicable publication context.
- Prevent cross-tenant content leakage during rendering, caching and domain reassignment.

## 15. Migration Dependency Order

Requires:

- Foundation schema.
- Academic structure schema.
- Student lifecycle schema.
- Shared file infrastructure.

Within this specification:

1. `institute_announcements`
2. `institute_announcement_targets`
3. `institute_notifications`
4. `institute_notification_deliveries`
5. `institute_websites`
6. `website_courses`, `website_faculty`, `website_branches`
7. `website_assets`
8. `website_domains` (WEB-BE-07)
9. `website_content_revocations` and `website_testimonial_consent_events` (introduced by WEB-BE-05/06; see their migrations)

`institute_website_pages` and `institute_website_posts` above are unimplemented proposals, not migration targets. Fixed pages are configuration and snapshot structures; blog management is out of scope.

Finance and academic operations are required for their corresponding automated notification workflows.

Shared outbox infrastructure is required for reliable asynchronous communication and publication processing.

Apply applicable constraints, indexes and RLS policies according to the approved migration strategy.

## 16. Pending Implementation Decisions

### Communication

The Milestone 06 architecture direction is recorded in DEC-2026-060 and `docs/features/m06-communication-architecture.md`. The communication structures remain logical except for `shared_outbox_events`, implemented by COM-BE-01 and documented in `07-platform.md` §24. The following implementation and production-activation dependencies remain pending:

- Provider account approval, supported sender/template/callback capabilities, regional restrictions, and verified provider pricing/billable units.
- Dedicated credential encryption key provisioning, rotation, recovery and access operations.
- Consent/legal basis, opt-out and suppression retention requirements.
- Tax, refund, chargeback, purchase reconciliation and financial record policies.
- Communication content, audience and delivery-history retention.
- Hosted pg_cron limits and worker deployment/monitoring operations.

Recommended product defaults are documented in DEC-2026-060 as pending final product-owner confirmation. Provider approvals and commercial/compliance policies block affected live delivery and billing only, not unrelated foundation development.

### Website

- Future page/post lifecycle details.
- WEB-BE-11 custom domain provider integration, DNS verification and HTTPS provisioning.
- Initial template catalog and JSONB content contracts.
- Public academic content approval and withdrawal policies.
- Published route uniqueness implementation.
- URL normalization, slug changes and redirects.
- Scheduled publication behavior when drafts change.
- Public file eligibility and asset withdrawal.
- Cache isolation and invalidation mechanisms.
- Website availability during subscription expiry.
- Public enquiry spam protection.
- Publication metadata and audit requirements.

Proposed enumerations, JSONB contracts, uniqueness mechanisms and unresolved publication policies require confirmation before affected migrations or operations are implemented.

## Milestone 06 architecture finalization addendum

This addendum supersedes Part A's earlier logical communication table sketches where they conflict. The communication tables below remain a **proposed logical design**, except `shared_outbox_events`, whose BE-01 foundation is physically implemented as documented in `07-platform.md` §24. Existing `institute_notifications` remains the Student Portal record and read-state contract; current event keys and APIs are preserved.

### Reused and extended structures

- Reuse existing institutes, branches, students, members, enrollments, guardian contact JSON, academic/finance/enquiry/website records, subscription plans and entitlements.
- Reuse `institute_notifications`; add only nullable tenant-safe `announcement_id` linkage if needed. Do not put delivery status on it.
- Extend student/member preference JSON using a validated versioned contract. Consent is never inferred from contact presence or existing arbitrary preference JSON.
- `shared_outbox_events` is implemented for BE-01 as specified in `07-platform.md`; future business database functions must insert events in the same transaction as their business updates. It is not a manual-send parent record. No existing notification trigger or producer has been migrated.

### Proposed Milestone 06 tables

| Table | Purpose and principal integrity boundary |
|---|---|
| `communication_requests` | Durable manual/bulk/scheduled business request; nullable system actor, optional tenant-safe `announcement_id`, immutable published content, idempotency, audience snapshot and aggregate progress. Draft/scheduled requests are editable/reschedulable until publication. |
| `communication_request_recipients` | Publication-time deduplicated student/member/guardian destination snapshot; null-aware unique recipient identity; no generic recipient or guardian entity. |
| `communication_settings` | One per institute; provider-config FK per channel, event/reminder policy, guardian policy, quiet hours and existing institute timezone. Provider selection FK permits a global config or a config owned by that institute only, enforced by a tenant-safe constraint/trigger. |
| `communication_provider_configs` | Global StudentConnect-managed and tenant-owned provider accounts, multiple accounts/providers per channel, provider account identity, state and encrypted credentials. Global selection is a tenant-safe reference, not a copied tenant row. Null-aware unique constraints separate global and institute scopes. |
| `communication_sender_identities` | Institute/provider-specific sender values and verification state. Composite tenant FK prevents selecting another tenant's sender. |
| `communication_templates` | Immutable channel/language/category versions and validated variables contract. |
| `communication_template_approvals` | Provider-account, sender, template-version and language-specific approval; non-null institute scope plus tenant-safe composite FKs/checks prevent cross-tenant approval reuse. Global templates/configs are permitted only as global references. |
| `institute_announcements` | Draft/scheduled/published/withdrawn/archived lifecycle. Published content immutable; correction creates a linked new announcement. |
| `institute_announcement_targets` | Tenant-safe branch/course/batch/student/member criteria. Resolve and snapshot recipients at publication. |
| `institute_notification_deliveries` | Durable per-destination/channel send queue and status, request/source linkage, lease/fence, allowance reservation and immutable price/unit snapshots. |
| `communication_delivery_attempts` | Append-only provider attempt history; lease owner and fencing token, safe response/error summary, provider ID and attempt outcome. Existing audit specs are logical only and do not record delivery attempts. |
| `communication_provider_events` | Authenticated callback identity and dedupe, received/occurred timestamps, payload hash and safe normalized fields. |
| `communication_prices` | Versioned selling price by channel/provider/category/billable unit/currency and effective period. Exact integer micro-paise: 1 INR = 100,000,000 micro-paise. |
| `communication_usage_periods` | Lockable per-institute/per-channel calendar-month allowance, reservation and consumption counters; month boundaries use the existing institute timezone; no rollover. |
| `communication_usage_reservations` | Durable allowance/credit hold linked to request and optionally delivery, with exact price/unit snapshot, state and idempotency. Required to recover or settle reservations after worker crashes; delivery summary fields alone are not an auditable reservation lifecycle. |
| `communication_credit_purchases` | Razorpay purchase/order/payment lifecycle in integer paise; pending purchases grant no credits. |
| `communication_credit_ledger` | Append-only INR service-credit grants, reservation holds, settlements, releases and adjustments, with unique idempotency key and FK to the durable reservation/purchase/delivery. Balance protected by per-institute transaction advisory lock; no negative spendable balance. |
| `communication_consent_events` | Append-only evidence of channel/category consent, opt-out/revocation and destination-specific consent keyed to existing student/member plus normalized destination hash. Latest applicable event derives current state; contact changes require new consent. Guardian events link to existing student profile/guardian slot. |

All institute-owned records use tenant-aware FKs and RLS. Client writes to provider secrets, delivery state, callbacks, reservations, prices and ledger are denied; backend authorization and service-only database operations enforce state transitions. Guardian destinations are protected snapshots, not a new guardian domain. The detailed API/event contract is in `docs/features/m06-communication-architecture.md`.

`communication_requests` includes nullable `announcement_id` with composite tenant FK and nullable `created_by_member_id` for system-generated reminder requests. Request recipients use partial unique indexes for student, member and guardian-slot identity; duplicate guardian destinations for the same student/request are additionally deduplicated by a keyed normalized destination hash. Scheduled requests remain editable/reschedulable until publication; publication freezes content, audience and channel selections.

`communication_settings` contains nullable selected provider config FKs for email, SMS and WhatsApp. A constraint trigger requires each selected config to be either global StudentConnect-managed or owned by the same institute. Provider configs permit multiple accounts/providers per channel; selection remains one active choice per institute/channel. Callback identity includes provider config/account identity.

`communication_template_approvals` carries `institute_id` and composite FKs for provider config, sender identity and tenant template. A global template can be approved for a global provider account only; institute-owned provider approvals must bind an institute-owned template or an explicitly approved global template under that same institute's account. No approval is inherited across accounts.

`communication_usage_reservations` has `id`, `institute_id`, `request_id`, nullable `delivery_id`, `usage_period_id`, `price_id`, `billable_unit`, `currency`, `price_micro_paise`, `estimated_units`, `reserved_allowance_units`, `reserved_credit_micro_paise`, `settled_units NULL`, `settled_credit_micro_paise NULL`, `status` (`reserved/settled/released/uncertain`), `idempotency_key`, lifecycle timestamps. Unique idempotency key and applicable request/delivery uniqueness; all quantities nonnegative; composite tenant FKs; indexes by request/status and usage-period/status. The ledger's `reservation_id` references this table with tenant-safe FK. Request-level rows aggregate each channel's full-send reservation; reservation rows are created atomically before any bulk delivery is dispatched.

Each delivery stores immutable `price_id`, `billable_unit`, `currency`, `price_micro_paise`, estimated units, and nullable settled units/amount. Reservation rows snapshot those values too, so later price versions cannot alter estimates or settlement. Settlement and release ledger entries have deterministic unique entry keys derived from reservation plus transition; duplicate worker/callback execution becomes a no-op. Ledger entry semantics: purchase credit `+`, credit reservation hold `-`, settlement converts/adjusts the hold to actual debit, release `+` for unused or definitely uncharged reserved credit, and manual/refund corrections are compensating entries. All account changes lock the institute credit boundary and reject a balance below zero.

`communication_consent_events` records subject type and existing student/member ID, guardian slot when applicable, channel, purpose/category, keyed hash of normalized destination, action (`consent/opt_out/revoke`), source, evidence reference, actor, effective time and created time. Append-only; latest event for the exact subject/channel/category/destination determines current consent. Destination changes do not inherit consent. Raw contact values remain in existing recipient structures and delivery snapshots under restricted access.

Allowance is consumed before purchased credits. Bulk requests reserve full estimated funding atomically before dispatch; if reservation fails, no recipient delivery is dispatched. Automated requests with insufficient funds skip and record the affected paid channel. Institute-owned provider usage does not reserve or debit StudentConnect credits. Confirmed usage settles once using the snapshotted price and billable units; definite non-billable failure releases; uncertain outcomes hold reservations pending reconciliation. Ledger corrections are compensating entries, never edits.

### Processing and provider security

Use the PostgreSQL outbox and delivery queue with short `SKIP LOCKED` claims, lease owner, expiry and monotonically increasing fencing token. Provider calls occur outside transactions. No exactly-once external delivery is claimed. Callback event IDs are unique per provider account; out-of-order callbacks cannot regress state. No automatic provider failover. Operational delivery failure notices are deduplicated, rate-limited and excluded from recursively generating failure notices.

Provider credentials use a proposed dedicated `COMMUNICATION_CREDENTIAL_ENCRYPTION_KEY` (256-bit key material) with AES-256-GCM, independent of JWT secrets; key version is stored beside ciphertext. Validate the key at startup only when real credential mode is enabled. Rotation requires decrypt/re-encrypt under controlled service-only access; old keys remain available for recovery until re-encryption is verified. Provisioning, backup/recovery and rotation procedures must be approved. Redact secret values. Real credential access remains disabled until prerequisites are satisfied. Local provider adapters simulate delivery by default.

Push is outside Milestone 06. Authentication email flows remain unchanged and independent of institute credit accounting.

### COM-BE-16 implemented pricing foundation

Migrations `20261227080000`–`20261227080004` implement the first physical pricing/entitlement slice. `platform_features` receives communication channel enablement, provider ownership and monthly allowance keys plus prepaid eligibility; no plan entitlements or rates are seeded. Effective entitlements continue to use `platform_plan_entitlements`, subscription overrides and `subscriptionsService.resolveEffectiveForInstitute`.

`communication_prices` stores UUID identity; channel/provider/ownership; `destination_scope`; category and billable unit; monotonically scoped version; INR selling currency; nullable provider cost amount and its separate three-letter currency; nullable selling price in micro-paise; effective period/status; and platform actor/retirement audit fields. The DB enforces supported channel/provider/unit pairs, ownership, price currency, safe integer ranges, institute-owned no-cost/no-selling-price policy, unique scope versions, and nonoverlapping active/scheduled periods. Client roles have no table access; `service_role` has read-only table access and actor-checked service RPCs create, activate and retire rows. Creating a future version closes the previous open period at the cutover. Price value dimensions are immutable; one-time period closure and scheduled activation are the lifecycle transitions.

`institute_notification_deliveries` has nullable `price_version`, `estimated_amount_micro_paise`, and `pricing_resolved_at` alongside existing reserved price fields. A price FK and snapshot consistency constraint prepare historical evidence for COM-BE-17. Once a snapshot is set, its pricing fields cannot be changed. COM-BE-16 does not create reservations, allowance usage, credit balances or ledger entries. See [`communication-pricing.md`](../api/communication-pricing.md).

### COM-BE-18 physical purchase and funding schema

Migrations `20261227100000`–`20261227100003` implement `communication_credit_purchases` with composite institute/member and institute/ledger foreign keys, idempotency uniqueness scoped by institute and Razorpay environment, account/environment scoped unique order and payment identities, INR micro-paise plus integer-paise amounts, separate purchase/payment/funding states, safe verification metadata, bounded reconciliation attempts (maximum five), and bounded refund/dispute evidence. `communication_credit_payment_events` stores only safe normalized evidence and deduplicates by gateway account, environment and Razorpay event ID; a repeated event ID with conflicting content is rejected. Both tables have RLS enabled and no client policies; all mutations use service-only RPCs.

The ledger adds nullable `credit_purchase_id` with a unique partial index and tenant-safe FK. `verified_test_purchase` is test-only. `verified_funding` retains the BE-17 funding semantics. `service_complete_communication_credit_purchase` locks the purchase and existing institute accounting advisory boundary, validates provider evidence, inserts at most one immutable ledger funding row, updates purchase funding state and enqueues `communication.purchase_confirmed` in the same transaction. Provider network calls remain outside that boundary. Purchases do not grant credits before captured payment is verified. Razorpay environment and minimum/maximum/tax policy remain operator configured and fail closed; no tax, gateway fee pass-through, invoice, refund or chargeback policy is inferred.
