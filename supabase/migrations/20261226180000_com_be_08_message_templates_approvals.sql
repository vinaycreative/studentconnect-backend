-- COM-BE-08 — Message Templates, Versions, Provider Approvals & System Seed Catalogue.
-- Reuses institutes, platform/institute RBAC, communication_provider_configs and communication_sender_identities.

insert into public.platform_permissions (key, module, description) values
  ('communication.templates.manage', 'communication', 'Create, version, activate and manage global system communication templates and managed approvals')
on conflict (key) do nothing;

insert into public.platform_role_permissions (role_id, permission_id)
select r.id, p.id
from public.platform_roles r
cross join public.platform_permissions p
where r.system_key = 'super_admin'
  and p.key = 'communication.templates.manage'
on conflict (role_id, permission_id) do nothing;

insert into public.institute_permissions (key, module, description) values
  ('communication.templates.read', 'communication', 'View system and institute communication templates, previews and approval status'),
  ('communication.templates.manage', 'communication', 'Customize, version, activate, archive and restore institute communication templates')
on conflict (key) do nothing;

insert into public.institute_role_permissions (institute_id, role_id, permission_id)
select r.institute_id, r.id, p.id
from public.institute_roles r
cross join public.institute_permissions p
where r.system_key = 'administrator'
  and p.key in ('communication.templates.read', 'communication.templates.manage')
on conflict do nothing;

-- ============================================================================
-- 1. communication_templates (one row per immutable version once activated)
-- ============================================================================
create table public.communication_templates (
  id uuid primary key default gen_random_uuid(),
  ownership_model text not null,
  institute_id uuid references public.institutes(id) on delete restrict,
  template_key text not null,
  event_type text,
  category text not null,
  channel text not null,
  language text not null default 'en',
  name text not null,
  subject text,
  content jsonb not null,
  variable_schema jsonb not null default '[]'::jsonb,
  mandatory_variables jsonb not null default '[]'::jsonb,
  version_number integer not null default 1,
  status text not null default 'draft',
  allow_customization boolean not null default true,
  system_template_id uuid references public.communication_templates(id) on delete restrict,
  revision integer not null default 1,
  activated_at timestamptz,
  archived_at timestamptz,
  created_by_platform_auth_id uuid references public.platform_auth(id) on delete restrict,
  updated_by_platform_auth_id uuid references public.platform_auth(id) on delete restrict,
  created_by_member_id uuid,
  updated_by_member_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint fk_comm_templates_created_member
    foreign key (institute_id, created_by_member_id) references public.institute_members(institute_id, id) on delete restrict,
  constraint fk_comm_templates_updated_member
    foreign key (institute_id, updated_by_member_id) references public.institute_members(institute_id, id) on delete restrict,

  constraint chk_comm_templates_ownership check (ownership_model in ('system', 'institute')),
  constraint chk_comm_templates_tenant check (
    (ownership_model = 'system' and institute_id is null)
    or (ownership_model = 'institute' and institute_id is not null)
  ),
  constraint chk_comm_templates_actors check (
    (ownership_model = 'system' and created_by_member_id is null and updated_by_member_id is null)
    or (ownership_model = 'institute'
      and created_by_member_id is not null
      and updated_by_member_id is not null
      and created_by_platform_auth_id is null
      and updated_by_platform_auth_id is null)
  ),
  constraint chk_comm_templates_key check (template_key ~ '^[a-z][a-z0-9._-]{1,99}$'),
  constraint chk_comm_templates_category check (
    category in ('announcement', 'enquiry', 'student', 'fees', 'attendance', 'academic', 'exam', 'website', 'communication', 'platform')
  ),
  constraint chk_comm_templates_channel check (channel in ('in_app', 'email', 'sms', 'whatsapp')),
  constraint chk_comm_templates_language check (language ~ '^[a-z]{2}(-[A-Z]{2})?$'),
  constraint chk_comm_templates_name check (length(btrim(name)) between 1 and 120),
  constraint chk_comm_templates_subject check (
    subject is null or (length(btrim(subject)) between 1 and 200 and subject !~ '[\r\n\000]')
  ),
  constraint chk_comm_templates_content check (jsonb_typeof(content) = 'object'),
  constraint chk_comm_templates_var_schema check (jsonb_typeof(variable_schema) = 'array'),
  constraint chk_comm_templates_mandatory_vars check (jsonb_typeof(mandatory_variables) = 'array'),
  constraint chk_comm_templates_version check (version_number > 0 and revision > 0),
  constraint chk_comm_templates_status check (status in ('draft', 'active', 'disabled', 'archived'))
);

create unique index uq_comm_templates_system_version
  on public.communication_templates (template_key, channel, language, version_number)
  where ownership_model = 'system';
create unique index uq_comm_templates_institute_version
  on public.communication_templates (institute_id, template_key, channel, language, version_number)
  where ownership_model = 'institute';
create unique index uq_comm_templates_system_active
  on public.communication_templates (template_key, channel, language)
  where ownership_model = 'system' and status = 'active';
create unique index uq_comm_templates_institute_active
  on public.communication_templates (institute_id, template_key, channel, language)
  where ownership_model = 'institute' and status = 'active';
create index idx_comm_templates_lookup
  on public.communication_templates (template_key, channel, language, status);
create index idx_comm_templates_institute
  on public.communication_templates (institute_id, category, status)
  where institute_id is not null;

create trigger trg_comm_templates_updated_at
  before update on public.communication_templates
  for each row execute function private.set_updated_at();

create or replace function private.protect_communication_template()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if old.status <> 'draft' or old.activated_at is not null then
      raise exception 'TEMPLATE_DELETE_FORBIDDEN' using errcode = '23514';
    end if;
    return old;
  end if;

  if old.activated_at is not null then
    if new.ownership_model is distinct from old.ownership_model
       or new.institute_id is distinct from old.institute_id
       or new.template_key is distinct from old.template_key
       or new.event_type is distinct from old.event_type
       or new.category is distinct from old.category
       or new.channel is distinct from old.channel
       or new.language is distinct from old.language
       or new.subject is distinct from old.subject
       or new.content is distinct from old.content
       or new.variable_schema is distinct from old.variable_schema
       or new.mandatory_variables is distinct from old.mandatory_variables
       or new.version_number is distinct from old.version_number
       or new.system_template_id is distinct from old.system_template_id
       or new.activated_at is distinct from old.activated_at then
      raise exception 'ACTIVATED_TEMPLATE_IMMUTABLE' using errcode = '23514';
    end if;
  end if;

  return new;
end;
$$;
revoke all on function private.protect_communication_template() from public, anon, authenticated;

create trigger trg_protect_communication_template
  before update or delete on public.communication_templates
  for each row execute function private.protect_communication_template();

-- ============================================================================
-- 2. communication_template_approvals (version + provider account + sender + language scoped)
-- ============================================================================
create table public.communication_template_approvals (
  id uuid primary key default gen_random_uuid(),
  ownership_model text not null,
  institute_id uuid references public.institutes(id) on delete restrict,
  template_id uuid not null references public.communication_templates(id) on delete restrict,
  provider_config_id uuid not null references public.communication_provider_configs(id) on delete restrict,
  sender_identity_id uuid references public.communication_sender_identities(id) on delete restrict,
  provider text not null,
  channel text not null,
  language text not null,
  provider_template_ref text,
  provider_template_category text,
  approval_status text not null default 'not_submitted',
  approval_mode text,
  is_simulated boolean not null default false,
  rejection_reason text,
  metadata jsonb not null default '{}'::jsonb,
  submitted_at timestamptz,
  decided_at timestamptz,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint chk_template_approvals_ownership check (ownership_model in ('managed', 'institute')),
  constraint chk_template_approvals_tenant check (
    (ownership_model = 'managed' and institute_id is null)
    or (ownership_model = 'institute' and institute_id is not null)
  ),
  constraint chk_template_approvals_channel check (channel in ('email', 'sms', 'whatsapp')),
  constraint chk_template_approvals_provider check (provider in ('smtp', 'ses', 'msg91', 'meta_cloud')),
  constraint chk_template_approvals_status check (
    approval_status in ('not_submitted', 'pending_approval', 'approved', 'rejected', 'paused', 'revoked')
  ),
  constraint chk_template_approvals_mode check (
    approval_mode is null or approval_mode in ('simulated', 'remote')
  ),
  constraint chk_template_approvals_simulated_not_remote check (
    is_simulated = false or approval_mode is distinct from 'remote'
  ),
  constraint chk_template_approvals_approved_state check (
    approval_status <> 'approved' or (decided_at is not null and approval_mode is not null)
  ),
  constraint chk_template_approvals_rejection_len check (
    rejection_reason is null or length(rejection_reason) <= 500
  ),
  constraint chk_template_approvals_metadata check (jsonb_typeof(metadata) = 'object'),
  constraint chk_template_approvals_version check (version > 0),
  constraint uq_template_approvals_scope unique nulls not distinct (
    ownership_model, institute_id, template_id, provider_config_id, sender_identity_id, language
  )
);

create index idx_template_approvals_lookup
  on public.communication_template_approvals (template_id, provider_config_id, language, approval_status);
create index idx_template_approvals_institute
  on public.communication_template_approvals (institute_id, approval_status)
  where institute_id is not null;

create trigger trg_template_approvals_updated_at
  before update on public.communication_template_approvals
  for each row execute function private.set_updated_at();

create or replace function private.validate_template_approval()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_tpl public.communication_templates%rowtype;
  v_cfg public.communication_provider_configs%rowtype;
  v_sender public.communication_sender_identities%rowtype;
begin
  select * into v_tpl from public.communication_templates where id = new.template_id;
  if not found then raise exception 'TEMPLATE_NOT_FOUND' using errcode = '23503'; end if;
  if v_tpl.channel <> new.channel then raise exception 'CHANNEL_MISMATCH' using errcode = '23514'; end if;
  if v_tpl.language <> new.language then raise exception 'LANGUAGE_MISMATCH' using errcode = '23514'; end if;

  select * into v_cfg from public.communication_provider_configs where id = new.provider_config_id;
  if not found then raise exception 'PROVIDER_NOT_FOUND' using errcode = '23503'; end if;
  if v_cfg.channel <> new.channel then raise exception 'CHANNEL_MISMATCH' using errcode = '23514'; end if;
  if v_cfg.provider <> new.provider then raise exception 'PROVIDER_MISMATCH' using errcode = '23514'; end if;

  if new.ownership_model = 'managed' then
    if v_tpl.ownership_model <> 'system' or v_cfg.ownership_model <> 'managed' then
      raise exception 'APPROVAL_OWNERSHIP_FORBIDDEN' using errcode = '42501';
    end if;
  else
    if v_tpl.ownership_model = 'institute' and v_tpl.institute_id <> new.institute_id then
      raise exception 'APPROVAL_OWNERSHIP_FORBIDDEN' using errcode = '42501';
    end if;
    if v_cfg.ownership_model = 'institute' and v_cfg.institute_id <> new.institute_id then
      raise exception 'APPROVAL_OWNERSHIP_FORBIDDEN' using errcode = '42501';
    end if;
  end if;

  if new.sender_identity_id is not null then
    select * into v_sender from public.communication_sender_identities where id = new.sender_identity_id;
    if not found then raise exception 'SENDER_NOT_FOUND' using errcode = '23503'; end if;
    if v_sender.channel <> new.channel or v_sender.provider_config_id <> new.provider_config_id then
      raise exception 'SENDER_SCOPE_MISMATCH' using errcode = '23514';
    end if;
  end if;

  if v_cfg.is_simulated = true and new.is_simulated = false then
    raise exception 'SIMULATED_PROVIDER_MISMATCH' using errcode = '23514';
  end if;

  return new;
end;
$$;
revoke all on function private.validate_template_approval() from public, anon, authenticated;

create trigger trg_validate_template_approval
  before insert or update on public.communication_template_approvals
  for each row execute function private.validate_template_approval();

-- ============================================================================
-- 3. RLS & privileges
-- ============================================================================
alter table public.communication_templates enable row level security;
alter table public.communication_template_approvals enable row level security;

revoke all on public.communication_templates from public, anon, authenticated, service_role;
revoke all on public.communication_template_approvals from public, anon, authenticated, service_role;

grant select, insert, update, delete on public.communication_templates to service_role;
grant select, insert, update on public.communication_template_approvals to service_role;

grant select on public.communication_templates to authenticated;
grant select on public.communication_template_approvals to authenticated;

create policy comm_templates_read on public.communication_templates
  for select to authenticated
  using (
    ownership_model = 'system'
    or (ownership_model = 'institute' and private.has_institute_permission(institute_id, 'communication.templates.read'))
  );

create policy template_approvals_read on public.communication_template_approvals
  for select to authenticated
  using (
    (ownership_model = 'institute' and private.has_institute_permission(institute_id, 'communication.templates.read'))
    or (ownership_model = 'managed' and exists (
      select 1 from public.communication_provider_configs p
      where p.id = communication_template_approvals.provider_config_id
        and p.ownership_model = 'managed' and p.status = 'active'
    ))
  );

-- ============================================================================
-- 4. Atomic activation & approval RPCs (service_role only)
-- ============================================================================
create or replace function public.service_activate_template_version(
  p_template_id uuid,
  p_expected_revision integer
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_tpl public.communication_templates%rowtype;
begin
  select * into v_tpl
  from public.communication_templates
  where id = p_template_id and revision = p_expected_revision
  for update;

  if not found or v_tpl.status not in ('draft', 'disabled') then
    return false;
  end if;

  -- Lock & deactivate any currently active version for the same exact scope.
  update public.communication_templates
  set status = 'disabled', revision = revision + 1
  where ownership_model = v_tpl.ownership_model
    and institute_id is not distinct from v_tpl.institute_id
    and template_key = v_tpl.template_key
    and channel = v_tpl.channel
    and language = v_tpl.language
    and status = 'active'
    and id <> v_tpl.id;

  update public.communication_templates
  set status = 'active',
      activated_at = coalesce(activated_at, clock_timestamp()),
      revision = revision + 1
  where id = v_tpl.id and revision = p_expected_revision;

  return found;
end;
$$;
revoke all on function public.service_activate_template_version(uuid, integer) from public, anon, authenticated;
grant execute on function public.service_activate_template_version(uuid, integer) to service_role;

create or replace function public.service_apply_template_approval(
  p_approval_id uuid,
  p_expected_version integer,
  p_approval_status text,
  p_approval_mode text default null,
  p_provider_template_ref text default null,
  p_rejection_reason text default null
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_row public.communication_template_approvals%rowtype;
begin
  if p_approval_status not in ('pending_approval', 'approved', 'rejected', 'paused', 'revoked') then
    raise exception 'INVALID_APPROVAL_STATUS' using errcode = '22023';
  end if;

  select * into v_row
  from public.communication_template_approvals
  where id = p_approval_id and version = p_expected_version
  for update;

  if not found then return false; end if;

  if p_approval_status = 'approved' then
    if p_approval_mode not in ('simulated', 'remote') then
      raise exception 'INVALID_APPROVAL_MODE' using errcode = '22023';
    end if;
    if v_row.is_simulated = true and p_approval_mode = 'remote' then
      raise exception 'SIMULATED_CANNOT_BE_REMOTE' using errcode = '23514';
    end if;
  end if;

  update public.communication_template_approvals
  set approval_status = p_approval_status,
      approval_mode = case when p_approval_status = 'approved' then p_approval_mode else approval_mode end,
      provider_template_ref = coalesce(nullif(btrim(p_provider_template_ref), ''), provider_template_ref),
      rejection_reason = case
        when p_approval_status = 'rejected' then left(btrim(coalesce(p_rejection_reason, '')), 500)
        else null
      end,
      submitted_at = case
        when p_approval_status = 'pending_approval' then coalesce(submitted_at, clock_timestamp())
        else submitted_at
      end,
      decided_at = case
        when p_approval_status in ('approved', 'rejected', 'revoked') then clock_timestamp()
        else decided_at
      end,
      version = version + 1
  where id = p_approval_id and version = p_expected_version;

  return found;
end;
$$;
revoke all on function public.service_apply_template_approval(uuid, integer, text, text, text, text) from public, anon, authenticated;
grant execute on function public.service_apply_template_approval(uuid, integer, text, text, text, text) to service_role;

-- ============================================================================
-- 5. Idempotent baseline system template seed (all approved event families)
-- ============================================================================
insert into public.communication_templates (
  ownership_model, institute_id, template_key, event_type, category, channel, language,
  name, subject, content, variable_schema, mandatory_variables,
  version_number, status, allow_customization, activated_at
) values
  ('system', null, 'student.admission_confirmed', 'student.admission_confirmed', 'student', 'in_app', 'en',
   'Admission Confirmed', 'Admission Confirmed',
   '{"title":"Admission confirmed at {{institute_name}}","message":"Welcome {{student_name}}! Your admission to {{course_name}} is confirmed."}'::jsonb,
   '["institute_name","student_name","course_name"]'::jsonb, '["student_name","course_name"]'::jsonb, 1, 'active', true, now()),
  ('system', null, 'student.admission_confirmed', 'student.admission_confirmed', 'student', 'email', 'en',
   'Admission Confirmed (Email)', 'Admission confirmed — {{institute_name}}',
   '{"subject":"Admission confirmed — {{institute_name}}","text":"Dear {{student_name}}, your admission to {{course_name}} at {{institute_name}} is confirmed.","use_layout":true}'::jsonb,
   '["institute_name","student_name","course_name"]'::jsonb, '["institute_name","student_name","course_name"]'::jsonb, 1, 'active', true, now()),
  ('system', null, 'student.admission_confirmed', 'student.admission_confirmed', 'student', 'email', 'hi',
   'प्रवेश की पुष्टि (Email)', '{{institute_name}} में प्रवेश की पुष्टि',
   '{"subject":"{{institute_name}} में प्रवेश की पुष्टि","text":"प्रिय {{student_name}}, {{institute_name}} में {{course_name}} के लिए आपका प्रवेश सुनिश्चित हो गया है।","use_layout":true}'::jsonb,
   '["institute_name","student_name","course_name"]'::jsonb, '["institute_name","student_name","course_name"]'::jsonb, 1, 'active', true, now()),
  ('system', null, 'student.admission_confirmed', 'student.admission_confirmed', 'student', 'sms', 'en',
   'Admission Confirmed (SMS)', null,
   '{"body":"Welcome {{student_name}}! Your admission to {{course_name}} at {{institute_name}} is confirmed."}'::jsonb,
   '["institute_name","student_name","course_name"]'::jsonb, '["student_name","course_name"]'::jsonb, 1, 'active', true, now()),
  ('system', null, 'student.admission_confirmed', 'student.admission_confirmed', 'student', 'whatsapp', 'en',
   'Admission Confirmed (WhatsApp)', null,
   '{"category":"utility","body":"Welcome {{student_name}}! Your admission to {{course_name}} at {{institute_name}} is confirmed."}'::jsonb,
   '["institute_name","student_name","course_name"]'::jsonb, '["student_name","course_name"]'::jsonb, 1, 'active', true, now()),

  ('system', null, 'student.enrollment_created', 'student.enrollment_created', 'student', 'in_app', 'en',
   'Course Enrollment Created', 'Enrollment Confirmed',
   '{"title":"Enrolled in {{course_name}}","message":"Hello {{student_name}}, you are now enrolled in {{course_name}} at {{institute_name}}."}'::jsonb,
   '["institute_name","student_name","course_name"]'::jsonb, '["student_name","course_name"]'::jsonb, 1, 'active', true, now()),

  ('system', null, 'student.batch_assignment_changed', 'student.batch_assignment_changed', 'student', 'in_app', 'en',
   'Batch Allocation Updated', 'Batch Updated',
   '{"title":"Batch updated: {{batch_name}}","message":"Hello {{student_name}}, your batch for {{course_name}} is now {{batch_name}}."}'::jsonb,
   '["student_name","course_name","batch_name"]'::jsonb, '["student_name","batch_name"]'::jsonb, 1, 'active', true, now()),

  ('system', null, 'enquiry.created', 'enquiry.created', 'enquiry', 'in_app', 'en',
   'New Enquiry Received', 'New Enquiry',
   '{"title":"New enquiry: {{enquiry_name}}","message":"A new enquiry for {{course_name}} has been recorded at {{institute_name}}."}'::jsonb,
   '["institute_name","enquiry_name","course_name"]'::jsonb, '["enquiry_name"]'::jsonb, 1, 'active', true, now()),

  ('system', null, 'enquiry.follow_up_due', 'enquiry.follow_up_due', 'enquiry', 'in_app', 'en',
   'Enquiry Follow-up Reminder', 'Follow-up Due',
   '{"title":"Follow-up due: {{enquiry_name}}","message":"Scheduled follow-up for {{enquiry_name}} is due on {{follow_up_date}}."}'::jsonb,
   '["enquiry_name","follow_up_date"]'::jsonb, '["enquiry_name","follow_up_date"]'::jsonb, 1, 'active', true, now()),

  ('system', null, 'fees.installment_reminder_due', 'fees.installment_reminder_due', 'fees', 'in_app', 'en',
   'Upcoming Fee Installment', 'Fee Reminder',
   '{"title":"Fee installment due on {{due_date}}","message":"Hello {{student_name}}, {{outstanding_amount}} is due on {{due_date}} at {{institute_name}}."}'::jsonb,
   '["institute_name","student_name","outstanding_amount","due_date"]'::jsonb, '["student_name","outstanding_amount","due_date"]'::jsonb, 1, 'active', true, now()),
  ('system', null, 'fees.installment_reminder_due', 'fees.installment_reminder_due', 'fees', 'sms', 'en',
   'Fee Reminder (SMS)', null,
   '{"body":"Reminder: {{student_name}}, fee of {{outstanding_amount}} is due on {{due_date}} at {{institute_name}}."}'::jsonb,
   '["institute_name","student_name","outstanding_amount","due_date"]'::jsonb, '["outstanding_amount","due_date"]'::jsonb, 1, 'active', true, now()),
  ('system', null, 'fees.installment_reminder_due', 'fees.installment_reminder_due', 'fees', 'whatsapp', 'en',
   'Fee Reminder (WhatsApp)', null,
   '{"category":"utility","body":"Hello {{student_name}}, your fee installment of {{outstanding_amount}} is due on {{due_date}} at {{institute_name}}."}'::jsonb,
   '["institute_name","student_name","outstanding_amount","due_date"]'::jsonb, '["outstanding_amount","due_date"]'::jsonb, 1, 'active', true, now()),

  ('system', null, 'fees.payment_confirmed', 'fees.payment_confirmed', 'fees', 'in_app', 'en',
   'Payment Confirmed', 'Payment Received',
   '{"title":"Payment received: {{payment_amount}}","message":"Thank you {{student_name}}. Payment of {{payment_amount}} has been recorded at {{institute_name}}."}'::jsonb,
   '["institute_name","student_name","payment_amount"]'::jsonb, '["student_name","payment_amount"]'::jsonb, 1, 'active', true, now()),
  ('system', null, 'fees.receipt_available', 'fees.receipt_available', 'fees', 'in_app', 'en',
   'Fee Receipt Available', 'Receipt Available',
   '{"title":"Receipt {{receipt_number}} ready","message":"Receipt {{receipt_number}} for {{payment_amount}} is now available."}'::jsonb,
   '["receipt_number","payment_amount"]'::jsonb, '["receipt_number"]'::jsonb, 1, 'active', true, now()),
  ('system', null, 'fees.adjustment_applied', 'fees.adjustment_applied', 'fees', 'in_app', 'en',
   'Fee Adjustment Applied', 'Fee Updated',
   '{"title":"Fee adjustment applied","message":"An adjustment of {{payment_amount}} has been applied for {{student_name}}."}'::jsonb,
   '["student_name","payment_amount"]'::jsonb, '["student_name","payment_amount"]'::jsonb, 1, 'active', true, now()),
  ('system', null, 'fees.refund_processed', 'fees.refund_processed', 'fees', 'in_app', 'en',
   'Refund Processed', 'Refund Confirmed',
   '{"title":"Refund processed: {{payment_amount}}","message":"A refund of {{payment_amount}} has been processed for {{student_name}}."}'::jsonb,
   '["student_name","payment_amount"]'::jsonb, '["student_name","payment_amount"]'::jsonb, 1, 'active', true, now()),

  ('system', null, 'attendance.absence_finalized', 'attendance.absence_finalized', 'attendance', 'in_app', 'en',
   'Student Absence Notice', 'Absence Recorded',
   '{"title":"Absence recorded on {{lecture_date}}","message":"{{student_name}} was marked absent for {{batch_name}} on {{lecture_date}}."}'::jsonb,
   '["student_name","batch_name","lecture_date"]'::jsonb, '["student_name","lecture_date"]'::jsonb, 1, 'active', true, now()),

  ('system', null, 'academic.lecture_rescheduled', 'academic.lecture_rescheduled', 'academic', 'in_app', 'en',
   'Lecture Rescheduled', 'Schedule Updated',
   '{"title":"Lecture rescheduled","message":"Your {{batch_name}} lecture is now scheduled for {{lecture_date}} at {{lecture_time}}."}'::jsonb,
   '["batch_name","lecture_date","lecture_time"]'::jsonb, '["lecture_date","lecture_time"]'::jsonb, 1, 'active', true, now()),
  ('system', null, 'academic.lecture_cancelled', 'academic.lecture_cancelled', 'academic', 'in_app', 'en',
   'Lecture Cancelled', 'Lecture Cancelled',
   '{"title":"Lecture cancelled","message":"The {{batch_name}} lecture on {{lecture_date}} has been cancelled."}'::jsonb,
   '["batch_name","lecture_date"]'::jsonb, '["lecture_date"]'::jsonb, 1, 'active', true, now()),
  ('system', null, 'academic.holiday_changed', 'academic.holiday_changed', 'academic', 'in_app', 'en',
   'Holiday Notification', 'Holiday Update',
   '{"title":"Holiday update: {{holiday_name}}","message":"{{institute_name}} updated holiday schedule for {{holiday_name}} on {{lecture_date}}."}'::jsonb,
   '["institute_name","holiday_name","lecture_date"]'::jsonb, '["holiday_name"]'::jsonb, 1, 'active', true, now()),
  ('system', null, 'academic.material_published', 'academic.material_published', 'academic', 'in_app', 'en',
   'Study Material Published', 'New Study Material',
   '{"title":"New material: {{material_title}}","message":"{{material_title}} has been published for {{batch_name}}."}'::jsonb,
   '["material_title","batch_name"]'::jsonb, '["material_title"]'::jsonb, 1, 'active', true, now()),
  ('system', null, 'academic.assignment_published', 'academic.assignment_published', 'academic', 'in_app', 'en',
   'Assignment Published', 'New Assignment',
   '{"title":"New assignment: {{assignment_title}}","message":"{{assignment_title}} is due on {{due_date}}."}'::jsonb,
   '["assignment_title","due_date"]'::jsonb, '["assignment_title","due_date"]'::jsonb, 1, 'active', true, now()),
  ('system', null, 'academic.assignment_deadline_changed', 'academic.assignment_deadline_changed', 'academic', 'in_app', 'en',
   'Assignment Deadline Updated', 'Deadline Updated',
   '{"title":"Deadline changed: {{assignment_title}}","message":"The deadline for {{assignment_title}} is now {{due_date}}."}'::jsonb,
   '["assignment_title","due_date"]'::jsonb, '["assignment_title","due_date"]'::jsonb, 1, 'active', true, now()),
  ('system', null, 'academic.assignment_evaluated', 'academic.assignment_evaluated', 'academic', 'in_app', 'en',
   'Assignment Evaluated', 'Assignment Result',
   '{"title":"Evaluated: {{assignment_title}}","message":"Your submission for {{assignment_title}} has been evaluated."}'::jsonb,
   '["assignment_title"]'::jsonb, '["assignment_title"]'::jsonb, 1, 'active', true, now()),

  ('system', null, 'exam.scheduled', 'exam.scheduled', 'exam', 'in_app', 'en',
   'Examination Scheduled', 'Exam Scheduled',
   '{"title":"Exam scheduled: {{exam_name}}","message":"{{exam_name}} is scheduled on {{exam_date}}."}'::jsonb,
   '["exam_name","exam_date"]'::jsonb, '["exam_name","exam_date"]'::jsonb, 1, 'active', true, now()),
  ('system', null, 'exam.schedule_changed', 'exam.schedule_changed', 'exam', 'in_app', 'en',
   'Examination Schedule Changed', 'Exam Updated',
   '{"title":"Exam updated: {{exam_name}}","message":"{{exam_name}} schedule has changed to {{exam_date}}."}'::jsonb,
   '["exam_name","exam_date"]'::jsonb, '["exam_name","exam_date"]'::jsonb, 1, 'active', true, now()),
  ('system', null, 'exam.results_published', 'exam.results_published', 'exam', 'in_app', 'en',
   'Exam Results Published', 'Results Published',
   '{"title":"Results ready: {{exam_name}}","message":"Official results for {{exam_name}} have been published."}'::jsonb,
   '["exam_name"]'::jsonb, '["exam_name"]'::jsonb, 1, 'active', true, now()),

  ('system', null, 'announcement.published', 'announcement.published', 'announcement', 'in_app', 'en',
   'New Announcement', 'Announcement',
   '{"title":"{{announcement_title}}","message":"{{announcement_summary}}"}'::jsonb,
   '["announcement_title","announcement_summary"]'::jsonb, '["announcement_title"]'::jsonb, 1, 'active', true, now()),

  -- Protected operational/platform templates (customization disabled).
  ('system', null, 'platform.subscription.expiring', 'platform.subscription.expiring', 'platform', 'in_app', 'en',
   'Subscription Expiring Reminder', 'Subscription Expiring',
   '{"title":"Plan expiring soon","message":"Your {{plan_name}} plan expires on {{due_date}}."}'::jsonb,
   '["plan_name","due_date"]'::jsonb, '["plan_name","due_date"]'::jsonb, 1, 'active', false, now()),
  ('system', null, 'communication.credits_low', 'communication.credits_low', 'communication', 'in_app', 'en',
   'Communication Balance Warning', 'Low Credits',
   '{"title":"Communication credits low","message":"Your current balance is {{balance_amount}} at {{institute_name}}."}'::jsonb,
   '["institute_name","balance_amount"]'::jsonb, '["balance_amount"]'::jsonb, 1, 'active', false, now()),
  ('system', null, 'communication.purchase_confirmed', 'communication.purchase_confirmed', 'communication', 'in_app', 'en',
   'Credit Purchase Confirmed', 'Credits Added',
   '{"title":"Credits purchased","message":"{{purchase_amount}} has been credited to {{institute_name}}."}'::jsonb,
   '["institute_name","purchase_amount"]'::jsonb, '["purchase_amount"]'::jsonb, 1, 'active', false, now()),
  ('system', null, 'communication.delivery_terminal_failure', 'communication.delivery_terminal_failure', 'communication', 'in_app', 'en',
   'Delivery Failure Alert', 'Delivery Failed',
   '{"title":"Delivery failed","message":"A communication delivery failed permanently ({{error_summary}})."}'::jsonb,
   '["error_summary"]'::jsonb, '["error_summary"]'::jsonb, 1, 'active', false, now())
on conflict do nothing;
