-- COM-BE-12 — Add 'resend' as the initial StudentConnect-managed email provider.
-- Preserves existing 'ses' identifiers for backward compatibility (marked deferred in app registry).
-- No existing migrations are modified and no historical records are deleted.

alter table public.communication_provider_configs
  drop constraint if exists chk_comm_provider_channel_provider;
alter table public.communication_provider_configs
  add constraint chk_comm_provider_channel_provider check (
    (channel = 'email' and provider in ('smtp', 'resend', 'ses'))
    or (channel = 'sms' and provider = 'msg91')
    or (channel = 'whatsapp' and provider in ('meta_cloud', 'msg91'))
  );

alter table public.communication_sender_identities
  drop constraint if exists chk_sender_provider,
  drop constraint if exists chk_sender_channel_combo;
alter table public.communication_sender_identities
  add constraint chk_sender_provider check (provider in ('smtp', 'resend', 'ses', 'msg91', 'meta_cloud')),
  add constraint chk_sender_channel_combo check (
    (channel = 'email' and provider in ('smtp', 'resend', 'ses') and identity_type in ('email_address', 'email_domain'))
    or (channel = 'sms' and provider = 'msg91' and identity_type = 'sms_sender_id')
    or (channel = 'whatsapp' and provider in ('meta_cloud', 'msg91') and identity_type = 'whatsapp_phone')
  );

alter table public.communication_template_approvals
  drop constraint if exists chk_template_approvals_provider;
alter table public.communication_template_approvals
  add constraint chk_template_approvals_provider check (provider in ('smtp', 'resend', 'ses', 'msg91', 'meta_cloud'));

alter table public.institute_notification_deliveries
  drop constraint if exists chk_deliveries_provider;
alter table public.institute_notification_deliveries
  add constraint chk_deliveries_provider check (provider in ('smtp', 'resend', 'ses', 'msg91', 'meta_cloud'));
