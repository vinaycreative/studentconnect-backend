-- COM-BE-33 — System Templates & Automatic Message Rendering
--
-- 1. Idempotently completes baseline system template coverage:
--      - Missing in_app templates (attendance.corrected, exam.cancelled,
--        exam.results_corrected, website.publication_changed).
--      - Baseline email (use_layout: true), sms, and whatsapp (category: 'utility')
--        templates for student/guardian communication (unapproved; zero fake
--        provider or DLT IDs).
-- 2. Adds private.resolve_and_render_in_app_template() enforcing:
--      - Precedence: active institute template -> active system template -> safe fallback.
--      - Deterministic {{variable}} substitution matching renderer.ts syntax.
--      - Strict unresolved-placeholder rejection (never emits {{var}}).
--      - Single-line CR/LF/NUL sanitization on title and length capping.
-- 3. Wires all 4 SQL notification handlers to resolve & render templates using
--    authoritative DB variables (zero client-provided text):
--      - service_handle_student_lifecycle_notification
--      - service_handle_fee_communication_event
--      - service_handle_academic_communication_event
--      - service_handle_com_be22_owner_notification
--
-- Preserves all COM-BE-27..32 policies, preferences, recipient rules,
-- admission batch consolidation, reminder occurrence states, action_data,
-- event keys, and external delivery safety gates.

-- ----------------------------------------------------------------------------
-- 1. Complete baseline system template catalog (idempotent, no overwrite)
-- ----------------------------------------------------------------------------

insert into public.communication_templates (
  ownership_model, institute_id, template_key, event_type, category, channel, language,
  name, subject, content, variable_schema, mandatory_variables,
  version_number, status, allow_customization, activated_at
) values
-- Missing in_app templates
(
  'system', null, 'attendance.corrected', 'attendance.corrected', 'attendance', 'in_app', 'en',
  'Attendance Corrected', 'Attendance corrected',
  '{"title":"Attendance corrected","message":"Your attendance record for {{batch_name}} ({{lecture_date}}) has been corrected."}'::jsonb,
  '["student_name","batch_name","lecture_date"]'::jsonb, '["lecture_date"]'::jsonb, 1, 'active', true, now()
),
(
  'system', null, 'exam.cancelled', 'exam.cancelled', 'exam', 'in_app', 'en',
  'Examination Cancelled', 'Examination cancelled',
  '{"title":"{{exam_name}}","message":"The examination {{exam_name}} has been cancelled."}'::jsonb,
  '["exam_name","institute_name"]'::jsonb, '["exam_name"]'::jsonb, 1, 'active', true, now()
),
(
  'system', null, 'exam.results_corrected', 'exam.results_corrected', 'exam', 'in_app', 'en',
  'Examination Results Corrected', 'Results corrected',
  '{"title":"{{exam_name}}","message":"A published examination result for {{exam_name}} was corrected."}'::jsonb,
  '["exam_name","student_name"]'::jsonb, '["exam_name"]'::jsonb, 1, 'active', true, now()
),
(
  'system', null, 'website.publication_changed', 'website.publication_changed', 'website', 'in_app', 'en',
  'Website Published', 'Website published',
  '{"title":"Website published","message":"Your website for {{institute_name}} is now live."}'::jsonb,
  '["institute_name","website_name"]'::jsonb, '["institute_name"]'::jsonb, 1, 'active', true, now()
),
-- Baseline email templates (safe layout; external channel disabled by default)
(
  'system', null, 'fees.installment_reminder_due', 'fees.installment_reminder_due', 'fees', 'email', 'en',
  'Fee Installment Reminder (Email)', 'Fee reminder — {{institute_name}}',
  '{"subject":"Fee reminder — {{institute_name}}","text":"Dear {{student_name}}, a fee installment of {{outstanding_amount}} is due on {{due_date}} at {{institute_name}}.","use_layout":true}'::jsonb,
  '["institute_name","student_name","outstanding_amount","due_date"]'::jsonb, '["outstanding_amount","due_date"]'::jsonb, 1, 'active', true, now()
),
(
  'system', null, 'fees.payment_confirmed', 'fees.payment_confirmed', 'fees', 'email', 'en',
  'Payment Confirmation (Email)', 'Payment received — {{institute_name}}',
  '{"subject":"Payment received — {{institute_name}}","text":"Dear {{student_name}}, we have received your payment of {{payment_amount}} at {{institute_name}}.","use_layout":true}'::jsonb,
  '["institute_name","student_name","payment_amount","payment_date"]'::jsonb, '["payment_amount"]'::jsonb, 1, 'active', true, now()
),
(
  'system', null, 'attendance.absence_finalized', 'attendance.absence_finalized', 'attendance', 'email', 'en',
  'Attendance Absence Notice (Email)', 'Absence notice — {{institute_name}}',
  '{"subject":"Absence notice — {{institute_name}}","text":"Dear {{student_name}}, an absence was recorded for {{batch_name}} on {{lecture_date}} at {{institute_name}}.","use_layout":true}'::jsonb,
  '["institute_name","student_name","batch_name","lecture_date"]'::jsonb, '["student_name","lecture_date"]'::jsonb, 1, 'active', true, now()
),
(
  'system', null, 'academic.holiday_changed', 'academic.holiday_changed', 'academic', 'email', 'en',
  'Holiday Notice (Email)', 'Holiday update — {{institute_name}}',
  '{"subject":"Holiday update — {{institute_name}}","text":"Holiday update from {{institute_name}}: {{holiday_name}} ({{holiday_start_date}} to {{holiday_end_date}}).","use_layout":true}'::jsonb,
  '["institute_name","holiday_name","holiday_start_date","holiday_end_date"]'::jsonb, '["holiday_name"]'::jsonb, 1, 'active', true, now()
),
(
  'system', null, 'exam.scheduled', 'exam.scheduled', 'exam', 'email', 'en',
  'Examination Scheduled (Email)', 'Exam scheduled: {{exam_name}}',
  '{"subject":"Exam scheduled: {{exam_name}}","text":"Dear {{student_name}}, {{exam_name}} has been scheduled on {{exam_date}} at {{institute_name}}.","use_layout":true}'::jsonb,
  '["institute_name","student_name","exam_name","exam_date"]'::jsonb, '["exam_name","exam_date"]'::jsonb, 1, 'active', true, now()
),
(
  'system', null, 'exam.approaching', 'exam.approaching', 'exam', 'email', 'en',
  'Examination Reminder (Email)', 'Exam reminder: {{exam_name}}',
  '{"subject":"Exam reminder: {{exam_name}}","text":"Reminder for {{student_name}}: {{exam_name}} is scheduled on {{exam_date}} at {{institute_name}}.","use_layout":true}'::jsonb,
  '["institute_name","student_name","exam_name","exam_date"]'::jsonb, '["exam_name","exam_date"]'::jsonb, 1, 'active', true, now()
),
(
  'system', null, 'exam.results_published', 'exam.results_published', 'exam', 'email', 'en',
  'Examination Results Published (Email)', 'Results published: {{exam_name}}',
  '{"subject":"Results published: {{exam_name}}","text":"Dear {{student_name}}, official results for {{exam_name}} are now available at {{institute_name}}.","use_layout":true}'::jsonb,
  '["institute_name","student_name","exam_name"]'::jsonb, '["exam_name"]'::jsonb, 1, 'active', true, now()
),
-- Baseline SMS templates (unapproved; require DLT approval before live sending)
(
  'system', null, 'fees.payment_confirmed', 'fees.payment_confirmed', 'fees', 'sms', 'en',
  'Payment Confirmation (SMS)', null,
  '{"body":"Payment of {{payment_amount}} received for {{student_name}} at {{institute_name}}. Thank you."}'::jsonb,
  '["institute_name","student_name","payment_amount"]'::jsonb, '["payment_amount"]'::jsonb, 1, 'active', true, now()
),
(
  'system', null, 'attendance.absence_finalized', 'attendance.absence_finalized', 'attendance', 'sms', 'en',
  'Attendance Absence Notice (SMS)', null,
  '{"body":"Alert: {{student_name}} was marked absent for {{batch_name}} on {{lecture_date}} at {{institute_name}}."}'::jsonb,
  '["institute_name","student_name","batch_name","lecture_date"]'::jsonb, '["student_name","lecture_date"]'::jsonb, 1, 'active', true, now()
),
(
  'system', null, 'academic.holiday_changed', 'academic.holiday_changed', 'academic', 'sms', 'en',
  'Holiday Notice (SMS)', null,
  '{"body":"{{institute_name}}: Holiday update for {{holiday_name}} ({{holiday_start_date}} to {{holiday_end_date}})."}'::jsonb,
  '["institute_name","holiday_name","holiday_start_date","holiday_end_date"]'::jsonb, '["holiday_name"]'::jsonb, 1, 'active', true, now()
),
(
  'system', null, 'exam.scheduled', 'exam.scheduled', 'exam', 'sms', 'en',
  'Examination Scheduled (SMS)', null,
  '{"body":"{{institute_name}}: {{exam_name}} is scheduled for {{exam_date}}."}'::jsonb,
  '["institute_name","exam_name","exam_date"]'::jsonb, '["exam_name","exam_date"]'::jsonb, 1, 'active', true, now()
),
(
  'system', null, 'exam.approaching', 'exam.approaching', 'exam', 'sms', 'en',
  'Examination Reminder (SMS)', null,
  '{"body":"Reminder from {{institute_name}}: {{exam_name}} is scheduled on {{exam_date}}."}'::jsonb,
  '["institute_name","exam_name","exam_date"]'::jsonb, '["exam_name","exam_date"]'::jsonb, 1, 'active', true, now()
),
(
  'system', null, 'exam.results_published', 'exam.results_published', 'exam', 'sms', 'en',
  'Examination Results Published (SMS)', null,
  '{"body":"{{institute_name}}: Official results for {{exam_name}} are now available."}'::jsonb,
  '["institute_name","exam_name"]'::jsonb, '["exam_name"]'::jsonb, 1, 'active', true, now()
),
-- Baseline WhatsApp templates (unapproved utility definitions; require provider approval)
(
  'system', null, 'fees.payment_confirmed', 'fees.payment_confirmed', 'fees', 'whatsapp', 'en',
  'Payment Confirmation (WhatsApp)', null,
  '{"category":"utility","body":"Hello {{student_name}}, we received your payment of {{payment_amount}} at {{institute_name}}."}'::jsonb,
  '["institute_name","student_name","payment_amount"]'::jsonb, '["payment_amount"]'::jsonb, 1, 'active', true, now()
),
(
  'system', null, 'attendance.absence_finalized', 'attendance.absence_finalized', 'attendance', 'whatsapp', 'en',
  'Attendance Absence Notice (WhatsApp)', null,
  '{"category":"utility","body":"Notice from {{institute_name}}: {{student_name}} was marked absent for {{batch_name}} on {{lecture_date}}."}'::jsonb,
  '["institute_name","student_name","batch_name","lecture_date"]'::jsonb, '["student_name","lecture_date"]'::jsonb, 1, 'active', true, now()
),
(
  'system', null, 'academic.holiday_changed', 'academic.holiday_changed', 'academic', 'whatsapp', 'en',
  'Holiday Notice (WhatsApp)', null,
  '{"category":"utility","body":"Holiday update from {{institute_name}}: {{holiday_name}} ({{holiday_start_date}} to {{holiday_end_date}})."}'::jsonb,
  '["institute_name","holiday_name","holiday_start_date","holiday_end_date"]'::jsonb, '["holiday_name"]'::jsonb, 1, 'active', true, now()
),
(
  'system', null, 'exam.scheduled', 'exam.scheduled', 'exam', 'whatsapp', 'en',
  'Examination Scheduled (WhatsApp)', null,
  '{"category":"utility","body":"{{institute_name}}: {{exam_name}} is scheduled on {{exam_date}} for {{student_name}}."}'::jsonb,
  '["institute_name","student_name","exam_name","exam_date"]'::jsonb, '["exam_name","exam_date"]'::jsonb, 1, 'active', true, now()
),
(
  'system', null, 'exam.approaching', 'exam.approaching', 'exam', 'whatsapp', 'en',
  'Examination Reminder (WhatsApp)', null,
  '{"category":"utility","body":"Reminder from {{institute_name}}: {{exam_name}} is scheduled on {{exam_date}}."}'::jsonb,
  '["institute_name","exam_name","exam_date"]'::jsonb, '["exam_name","exam_date"]'::jsonb, 1, 'active', true, now()
),
(
  'system', null, 'exam.results_published', 'exam.results_published', 'exam', 'whatsapp', 'en',
  'Examination Results Published (WhatsApp)', null,
  '{"category":"utility","body":"{{institute_name}}: Official results for {{exam_name}} are now available."}'::jsonb,
  '["institute_name","exam_name"]'::jsonb, '["exam_name"]'::jsonb, 1, 'active', true, now()
)
on conflict do nothing;

-- ----------------------------------------------------------------------------
-- 2. Single authoritative PostgreSQL in-app template resolver + renderer
--    Matches resolver.service.ts precedence and renderer.ts {{var}} syntax.
--    Never emits unresolved placeholders; safely falls back if missing/invalid.
-- ----------------------------------------------------------------------------

create or replace function private.resolve_and_render_in_app_template(
  p_institute_id uuid,
  p_template_key text,
  p_variables jsonb,
  p_default_title text,
  p_default_message text,
  p_prefer_default_for_system boolean default false
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tpl record;
  v_title text;
  v_message text;
  v_var_key text;
  v_var_val text;
  v_vars jsonb := coalesce(p_variables, '{}'::jsonb);
begin
  -- Precedence: 1) active institute-customized template, 2) active system template.
  select id, ownership_model, content into v_tpl
  from public.communication_templates
  where ownership_model = 'institute'
    and institute_id = p_institute_id
    and template_key = p_template_key
    and channel = 'in_app'
    and language = 'en'
    and status = 'active'
  limit 1;

  if not found and not p_prefer_default_for_system then
    select id, ownership_model, content into v_tpl
    from public.communication_templates
    where ownership_model = 'system'
      and institute_id is null
      and template_key = p_template_key
      and channel = 'in_app'
      and language = 'en'
      and status = 'active'
    limit 1;
  end if;

  if v_tpl.id is null then
    return jsonb_build_object(
      'title', left(regexp_replace(coalesce(p_default_title, 'Notification'), E'[\\r\\n]+', ' ', 'g'), 200),
      'message', left(coalesce(p_default_message, ''), 2000),
      'template_id', null,
      'ownership_model', null,
      'fallback_used', true
    );
  end if;

  v_title := coalesce(v_tpl.content ->> 'title', '');
  v_message := coalesce(v_tpl.content ->> 'message', '');

  for v_var_key, v_var_val in
    select key, value from jsonb_each_text(v_vars)
  loop
    v_title := regexp_replace(v_title, '\{\{\s*' || v_var_key || '\s*\}\}', replace(replace(coalesce(v_var_val, ''), '\', '\\'), '&', '\&'), 'g');
    v_message := regexp_replace(v_message, '\{\{\s*' || v_var_key || '\s*\}\}', replace(replace(coalesce(v_var_val, ''), '\', '\\'), '&', '\&'), 'g');
  end loop;

  v_title := btrim(regexp_replace(v_title, E'[\\r\\n]+', ' ', 'g'));
  v_message := btrim(v_message);

  -- Strict safety check: never deliver unresolved placeholders or empty content.
  if v_title = '' or v_message = '' or v_title ~ '\{\{|\}\}' or v_message ~ '\{\{|\}\}' then
    return jsonb_build_object(
      'title', left(regexp_replace(coalesce(p_default_title, 'Notification'), E'[\\r\\n]+', ' ', 'g'), 200),
      'message', left(coalesce(p_default_message, ''), 2000),
      'template_id', v_tpl.id,
      'ownership_model', v_tpl.ownership_model,
      'fallback_used', true
    );
  end if;

  return jsonb_build_object(
    'title', left(v_title, 200),
    'message', left(v_message, 2000),
    'template_id', v_tpl.id,
    'ownership_model', v_tpl.ownership_model,
    'fallback_used', false
  );
end;
$$;

revoke all on function private.resolve_and_render_in_app_template(uuid, text, jsonb, text, text, boolean) from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 3. Wire service_handle_com_be22_owner_notification to template rendering
-- ----------------------------------------------------------------------------

create or replace function public.service_handle_com_be22_owner_notification(
  p_event_id uuid, p_worker_id text, p_fencing_token bigint
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event public.shared_outbox_events%rowtype;
  v_policy jsonb;
  v_category text;
  v_institute_id uuid;
  v_institute_name text;
  v_owner_member_id uuid;
  v_prefs jsonb;
  v_title text;
  v_message text;
  v_rendered jsonb;
  v_event_key text;
  v_resource_type text;
  v_resource_id uuid;
  v_amount bigint;
  v_purchase_reference text;
  v_site_name text;
begin
  select * into v_event from public.shared_outbox_events where id = p_event_id for update;
  if not found or v_event.status <> 'processing' or v_event.event_version <> 1
     or v_event.locked_by <> p_worker_id or v_event.fencing_token <> p_fencing_token
     or v_event.locked_until <= clock_timestamp()
     or v_event.event_type not in ('website.publication_changed','communication.purchase_confirmed') then
    return false;
  end if;

  v_category := case when v_event.event_type = 'website.publication_changed' then 'website' else 'communication' end;
  v_policy := private.effective_event_policy(v_event.institute_id, v_event.event_type);

  if coalesce((v_policy ->> 'enabled')::boolean, false) then
    if coalesce(v_policy -> 'channels', '[]'::jsonb) - 'in_app' <> '[]'::jsonb then
      raise exception 'OPERATIONAL_EXTERNAL_DELIVERY_NOT_IMPLEMENTED' using errcode = '0A000';
    end if;

    if v_event.event_type = 'website.publication_changed' then
      select w.institute_id, i.name, i.owner_member_id, m.notification_preferences, coalesce(nullif(btrim(w.slug), ''), i.name)
        into v_institute_id, v_institute_name, v_owner_member_id, v_prefs, v_site_name
        from public.institute_websites w join public.institutes i on i.id = w.institute_id
        join public.institute_members m on m.institute_id = i.id and m.id = i.owner_member_id and m.status = 'active'
       where w.id = v_event.aggregate_id and w.institute_id = v_event.institute_id
         and w.status = 'published' and w.published_revision = (v_event.payload->>'revision')::integer;
      if v_owner_member_id is not null then
        v_rendered := private.resolve_and_render_in_app_template(
          v_institute_id, 'website.publication_changed',
          jsonb_build_object('institute_name', v_institute_name, 'website_name', v_site_name),
          'Website published', 'Your institute website publication is live.'
        );
        v_title := v_rendered ->> 'title';
        v_message := v_rendered ->> 'message';
        v_event_key := 'website_published:'||v_event.aggregate_id::text||':'||(v_event.payload->>'revision');
        v_resource_type := 'institute_website';
        v_resource_id := v_event.aggregate_id;
      end if;
    else
      select p.institute_id, i.name, i.owner_member_id, m.notification_preferences, p.requested_credit_paise, p.purchase_reference
        into v_institute_id, v_institute_name, v_owner_member_id, v_prefs, v_amount, v_purchase_reference
        from public.communication_credit_purchases p
        join public.institutes i on i.id = p.institute_id
        join public.institute_members m on m.institute_id = i.id and m.id = i.owner_member_id and m.status = 'active'
        join public.communication_credit_ledger l on l.institute_id = p.institute_id and l.id = p.ledger_entry_id
       where p.id = v_event.aggregate_id and p.institute_id = v_event.institute_id
         and p.purchase_status = 'paid' and p.payment_status = 'captured' and p.funding_status = 'funded'
         and l.credit_purchase_id = p.id and l.transaction_type in ('verified_funding','test_funding','verified_test_purchase');
      if v_owner_member_id is not null then
        v_rendered := private.resolve_and_render_in_app_template(
          v_institute_id, 'communication.purchase_confirmed',
          jsonb_build_object(
            'institute_name', v_institute_name,
            'purchase_amount', 'INR ' || (v_amount::numeric / 100)::text,
            'purchase_reference', v_purchase_reference
          ),
          'Communication credits purchased',
          'Purchase '||v_purchase_reference||' added INR '||(v_amount::numeric / 100)::text||' of communication credits.',
          true
        );
        v_title := v_rendered ->> 'title';
        v_message := v_rendered ->> 'message';
        v_event_key := 'communication_purchase_confirmed:'||v_event.aggregate_id::text;
        v_resource_type := 'communication_credit_purchase';
        v_resource_id := v_event.aggregate_id;
      end if;
    end if;

    if v_owner_member_id is not null
       and private.is_in_app_recipient_eligible(v_event.institute_id, v_event.event_type, v_category, 'member', v_prefs) then
      insert into public.institute_notifications(
        institute_id, member_id, notification_type, title, message, event_key, action_data
      ) values (
        v_institute_id, v_owner_member_id, v_event.event_type, v_title, v_message, v_event_key,
        jsonb_build_object('resource_type',v_resource_type,'resource_id',v_resource_id,'action','view')
      ) on conflict (institute_id, member_id, event_key) where member_id is not null do nothing;
    end if;
  end if;

  update public.shared_outbox_events set status='processed', locked_by=null, locked_until=null,
    processed_at=clock_timestamp(), last_error=null
   where id=p_event_id and status='processing' and locked_by=p_worker_id
     and fencing_token=p_fencing_token and locked_until>clock_timestamp();
  return found;
end;
$$;

revoke all on function public.service_handle_com_be22_owner_notification(uuid, text, bigint) from public, anon, authenticated;
grant execute on function public.service_handle_com_be22_owner_notification(uuid, text, bigint) to service_role;

-- ----------------------------------------------------------------------------
-- 4. Wire service_handle_student_lifecycle_notification to template rendering
-- ----------------------------------------------------------------------------

create or replace function public.service_handle_student_lifecycle_notification(
  p_event_id uuid,
  p_worker_id text,
  p_fencing_token bigint
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event public.shared_outbox_events%rowtype;
  v_occurrence public.communication_reminder_occurrences%rowtype;
  v_occ_found boolean := false;
  v_reval jsonb;
  v_followup public.student_enquiry_followups%rowtype;
  v_tz text;
  v_inst_name text;
  v_dispatched_count integer := 0;
  v_policy jsonb;
  v_has_in_app boolean := false;
  v_has_external boolean := false;
  v_enquiry public.student_enquiries%rowtype;
  v_owner_member_id uuid;
  v_assignee_authorized boolean := false;
  v_member_id uuid;
  v_student_id uuid;
  v_student_name text;
  v_course_name text;
  v_batch_name text;
  v_prefs jsonb;
  v_event_key text;
  v_display_name text;
  v_title text;
  v_message text;
  v_rendered jsonb;
  v_channels jsonb;
  v_categories jsonb;
begin
  select * into v_event
  from public.shared_outbox_events
  where id = p_event_id
  for update;

  if not found or v_event.status <> 'processing'
     or v_event.event_type not in (
       'enquiry.created','enquiry.assigned','enquiry.follow_up_due',
       'student.admission_confirmed','student.batch_assignment_changed'
     )
     or v_event.event_version <> 1
     or v_event.locked_by <> p_worker_id
     or v_event.fencing_token <> p_fencing_token
     or v_event.locked_until <= clock_timestamp() then
    return false;
  end if;

  select name, timezone into v_inst_name, v_tz from public.institutes where id = v_event.institute_id;

  if v_event.event_type = 'enquiry.follow_up_due' then
    v_policy := private.effective_reminder_policy(v_event.institute_id, 'enquiry_follow_up');
    select * into v_occurrence from public.communication_reminder_occurrences o
    where o.institute_id = v_event.institute_id
      and o.occurrence_key = substring(v_event.idempotency_key from '^followup_reminder:(.*)$')
      and o.resource_id = v_event.aggregate_id
      and o.status = 'queued'
    for update;
    v_occ_found := found;

    if v_occ_found then
      v_reval := public.service_revalidate_enquiry_followup_reminder(
        v_occurrence.institute_id, v_occurrence.resource_id,
        v_occurrence.deadline_revision, v_occurrence.interval_key, v_occurrence.scheduled_for
      );
      if coalesce((v_reval ->> 'relevant')::boolean, false) is not true then
        update public.communication_reminder_occurrences
        set status = 'suppressed', reason_code = coalesce(v_reval ->> 'reason_code', 'FOLLOWUP_INELIGIBLE')
        where id = v_occurrence.id;
      else
        v_has_in_app := coalesce(v_policy -> 'channels', '[]'::jsonb) ? 'in_app';
        v_has_external := coalesce(v_policy -> 'channels', '[]'::jsonb) - 'in_app' <> '[]'::jsonb;
        select channels, categories into v_channels, v_categories
        from public.communication_settings where institute_id = v_event.institute_id;

        if coalesce((v_channels ->> 'in_app')::boolean, true) is not true
           or coalesce((v_categories ->> 'enquiry')::boolean, true) is not true then
          update public.communication_reminder_occurrences
          set status = 'suppressed', reason_code = 'CHANNEL_OR_CATEGORY_DISABLED'
          where id = v_occurrence.id;
        elsif v_has_external and not v_has_in_app then
          raise exception 'LIFECYCLE_EXTERNAL_DELIVERY_NOT_IMPLEMENTED' using errcode = '0A000';
        elsif not (coalesce(v_policy -> 'recipients', '[]'::jsonb) ? 'member') then
          update public.communication_reminder_occurrences
          set status = 'suppressed', reason_code = 'TARGET_DISABLED'
          where id = v_occurrence.id;
        else
          select * into v_followup from public.student_enquiry_followups
          where institute_id = v_event.institute_id and id = v_event.aggregate_id;
          select * into v_enquiry from public.student_enquiries
          where institute_id = v_event.institute_id and id = v_followup.enquiry_id;

          v_display_name := left(coalesce(nullif(btrim(v_enquiry.student_name), ''), 'a prospective student'), 120);
          v_rendered := private.resolve_and_render_in_app_template(
            v_event.institute_id, 'enquiry.follow_up_due',
            jsonb_build_object(
              'institute_name', coalesce(v_inst_name, ''),
              'enquiry_name', v_display_name,
              'student_name', v_display_name,
              'followup_at', case when v_followup.followup_at is not null and v_tz is not null
                then to_char(v_followup.followup_at at time zone v_tz, 'YYYY-MM-DD HH24:MI') || ' ' || v_tz else '' end,
              'follow_up_date', case when v_followup.followup_at is not null and v_tz is not null
                then to_char(v_followup.followup_at at time zone v_tz, 'YYYY-MM-DD') else '' end
            ),
            'Enquiry follow-up due',
            case
              when v_followup.followup_at is not null and v_tz is not null
                then 'Your scheduled follow-up with ' || v_display_name || ' (' || to_char(v_followup.followup_at at time zone v_tz, 'YYYY-MM-DD HH24:MI') || ' ' || v_tz || ') is due.'
              else 'Your scheduled follow-up with ' || v_display_name || ' is due.'
            end
          );
          v_title := v_rendered ->> 'title';
          v_message := v_rendered ->> 'message';
          v_event_key := 'enquiry.follow_up_due:' || v_occurrence.occurrence_key;

          for v_member_id, v_prefs in
            select distinct m.id, m.notification_preferences
            from private.resolve_enquiry_followup_recipients(
              v_event.institute_id, v_followup.member_id, v_enquiry.branch_id, v_enquiry.assigned_member_id
            ) as rid
            join public.institute_members m
              on m.institute_id = v_event.institute_id and m.id = rid and m.status = 'active'
          loop
            if private.recipient_allows_in_app(v_prefs, 'enquiry') then
              insert into public.institute_notifications(
                institute_id, member_id, notification_type, title, message, event_key, action_data
              ) values (
                v_event.institute_id, v_member_id, 'enquiry_follow_up_due', v_title, v_message, v_event_key,
                jsonb_build_object('resource_type', 'enquiry', 'resource_id', v_enquiry.id, 'action', 'view')
              ) on conflict (institute_id, member_id, event_key) where member_id is not null do nothing;
              v_dispatched_count := v_dispatched_count + 1;
            end if;
          end loop;

          if v_dispatched_count > 0 then
            update public.communication_reminder_occurrences
            set status = 'dispatched',
                reason_code = case when v_has_external then 'DISPATCHED_IN_APP_ONLY' else 'DISPATCHED_IN_APP' end
            where id = v_occurrence.id;
          else
            update public.communication_reminder_occurrences
            set status = 'suppressed', reason_code = 'PREFERENCE_DISABLED'
            where id = v_occurrence.id;
          end if;
        end if;
      end if;
    end if;

    update public.shared_outbox_events set status='processed',locked_by=null,locked_until=null,
      processed_at=clock_timestamp(),last_error=null
    where id=p_event_id and status='processing' and locked_by=p_worker_id
      and fencing_token=p_fencing_token and locked_until>clock_timestamp();
    return found;
  end if;

  v_policy := private.effective_event_policy(v_event.institute_id, v_event.event_type);

  if coalesce((v_policy ->> 'enabled')::boolean, false) then
    v_has_in_app := coalesce(v_policy -> 'channels', '[]'::jsonb) ? 'in_app';
    v_has_external := coalesce(v_policy -> 'channels', '[]'::jsonb) - 'in_app' <> '[]'::jsonb;
    if v_has_external and not v_has_in_app then
      raise exception 'LIFECYCLE_EXTERNAL_DELIVERY_NOT_IMPLEMENTED' using errcode = '0A000';
    end if;

    if v_has_in_app and v_event.event_type = 'enquiry.created' then
      select e.* into v_enquiry
      from public.student_enquiries e
      where e.institute_id = v_event.institute_id
        and e.id = v_event.aggregate_id;

      if found then
        select i.owner_member_id into v_owner_member_id
        from public.institutes i
        inner join public.institute_members m
          on m.institute_id = i.id and m.id = i.owner_member_id and m.status = 'active'
        inner join public.institute_auth a
          on a.id = m.auth_id and a.status = 'active'
        where i.id = v_event.institute_id and i.status <> 'deactivated';

        if v_enquiry.assigned_member_id is not null then
          v_assignee_authorized := private.resolve_enquiry_member_authorized(
            v_event.institute_id, v_enquiry.assigned_member_id, v_enquiry.branch_id
          );
        end if;

        v_display_name := left(coalesce(nullif(btrim(v_enquiry.student_name), ''), 'a prospective student'), 120);
        v_rendered := private.resolve_and_render_in_app_template(
          v_event.institute_id, 'enquiry.created',
          jsonb_build_object(
            'institute_name', coalesce(v_inst_name, ''),
            'enquiry_name', v_display_name,
            'enquiry_source', coalesce(v_enquiry.source, '')
          ),
          case when v_enquiry.source = 'website' then 'New website enquiry' else 'New enquiry' end,
          case when v_enquiry.source = 'website'
            then 'A new enquiry has been received from ' || v_display_name || ' through your institute website.'
            else 'A new enquiry has been created for ' || v_display_name || '.'
          end,
          true
        );
        v_title := v_rendered ->> 'title';
        v_message := v_rendered ->> 'message';
        v_event_key := 'enquiry.created:' || v_enquiry.id::text;

        for v_member_id, v_prefs in
          select distinct m.id, m.notification_preferences
          from public.institute_members m
          where m.institute_id = v_event.institute_id and m.status = 'active'
            and (
              (v_owner_member_id is not null and m.id = v_owner_member_id)
              or (v_assignee_authorized and m.id = v_enquiry.assigned_member_id)
              or (not v_assignee_authorized and private.resolve_enquiry_member_authorized(v_event.institute_id, m.id, v_enquiry.branch_id))
            )
        loop
          if private.is_in_app_recipient_eligible(v_event.institute_id, v_event.event_type, 'enquiry', 'member', v_prefs) then
            insert into public.institute_notifications(
              institute_id, member_id, notification_type, title, message, event_key, action_data
            ) values (
              v_event.institute_id, v_member_id, 'enquiry_created', v_title, v_message, v_event_key,
              jsonb_build_object('resource_type', 'enquiry', 'resource_id', v_enquiry.id, 'action', 'view')
            ) on conflict (institute_id, member_id, event_key) where member_id is not null do nothing;
          end if;
        end loop;
      end if;

    elsif v_has_in_app and v_event.event_type = 'enquiry.assigned' then
      select e.* into v_enquiry
      from public.student_enquiries e
      where e.institute_id = v_event.institute_id and e.id = v_event.aggregate_id;

      if found
         and v_enquiry.assigned_member_id is not null
         and split_part(v_event.idempotency_key, ':', 3) = v_enquiry.assigned_member_id::text
         and private.resolve_enquiry_member_authorized(v_event.institute_id, v_enquiry.assigned_member_id, v_enquiry.branch_id) then
        select m.id, m.notification_preferences into v_member_id, v_prefs
        from public.institute_members m
        where m.institute_id = v_event.institute_id and m.id = v_enquiry.assigned_member_id and m.status = 'active';

        if v_member_id is not null
           and private.is_in_app_recipient_eligible(v_event.institute_id, v_event.event_type, 'enquiry', 'member', v_prefs) then
          v_display_name := left(coalesce(nullif(btrim(v_enquiry.student_name), ''), 'a prospective student'), 120);
          v_rendered := private.resolve_and_render_in_app_template(
            v_event.institute_id, 'enquiry.assigned',
            jsonb_build_object('institute_name', coalesce(v_inst_name, ''), 'enquiry_name', v_display_name),
            'Enquiry assigned',
            'An enquiry for ' || v_display_name || ' has been assigned to you.'
          );
          v_event_key := 'enquiry.assigned:' || v_enquiry.id::text || ':' || v_member_id::text || ':' || v_event.id::text;
          insert into public.institute_notifications(
            institute_id, member_id, notification_type, title, message, event_key, action_data
          ) values (
            v_event.institute_id, v_member_id, 'enquiry_assigned',
            v_rendered ->> 'title', v_rendered ->> 'message', v_event_key,
            jsonb_build_object('resource_type', 'enquiry', 'resource_id', v_enquiry.id, 'action', 'view')
          ) on conflict (institute_id, member_id, event_key) where member_id is not null do nothing;
        end if;
      end if;

    elsif v_has_in_app and v_event.event_type = 'student.admission_confirmed' then
      v_event_key := v_event.event_type || ':' || v_event.aggregate_id::text;
      select e.student_id, s.first_name, c.name, s.notification_preferences
        into v_student_id, v_student_name, v_course_name, v_prefs
      from public.student_enrollments e
      join public.students s on s.institute_id=e.institute_id and s.id=e.student_id and s.status='active' and s.auth_id is not null
      left join public.academic_courses c on c.institute_id=e.institute_id and c.id=e.course_id
      where e.institute_id=v_event.institute_id and e.id=v_event.aggregate_id;

      if v_student_id is not null
         and private.is_in_app_recipient_eligible(v_event.institute_id, v_event.event_type, 'student', 'student', v_prefs) then
        select b.name into v_batch_name
        from public.student_batch_assignments ba
        join public.academic_batches b on b.institute_id = ba.institute_id and b.id = ba.batch_id
        where ba.institute_id = v_event.institute_id
          and ba.enrollment_id = v_event.aggregate_id
          and ba.change_reason = 'Initial admission'
        order by ba.created_at asc, ba.id asc
        limit 1;

        v_message := case
          when v_batch_name is not null and btrim(v_batch_name) <> ''
            then 'Your admission has been confirmed. Initial batch: ' || left(btrim(v_batch_name), 100) || '.'
          else 'Your admission has been confirmed.'
        end;

        v_rendered := private.resolve_and_render_in_app_template(
          v_event.institute_id, 'student.admission_confirmed',
          jsonb_build_object(
            'institute_name', coalesce(v_inst_name, ''),
            'student_name', coalesce(v_student_name, ''),
            'course_name', coalesce(v_course_name, ''),
            'batch_name', coalesce(v_batch_name, '')
          ),
          'Admission confirmed', v_message, true
        );

        insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data)
        values (v_event.institute_id,v_student_id,'admission_confirmed',v_rendered->>'title',v_rendered->>'message',v_event_key,
          jsonb_build_object('resource_type','student_enrollment','resource_id',v_event.aggregate_id,'action','view'))
        on conflict (institute_id,student_id,event_key) where student_id is not null do nothing;
      end if;

    elsif v_has_in_app and v_event.event_type = 'student.batch_assignment_changed' then
      v_event_key := v_event.event_type || ':' || v_event.aggregate_id::text;
      select e.student_id, s.first_name, c.name, b.name, s.notification_preferences
        into v_student_id, v_student_name, v_course_name, v_batch_name, v_prefs
      from public.student_batch_assignments a
      join public.student_enrollments e on e.institute_id=a.institute_id and e.id=a.enrollment_id
      join public.students s on s.institute_id=e.institute_id and s.id=e.student_id and s.status='active' and s.auth_id is not null
      left join public.academic_courses c on c.institute_id=e.institute_id and c.id=e.course_id
      left join public.academic_batches b on b.institute_id=a.institute_id and b.id=a.batch_id
      where a.institute_id=v_event.institute_id and a.id=v_event.aggregate_id;
      if v_student_id is not null
         and private.is_in_app_recipient_eligible(v_event.institute_id, v_event.event_type, 'student', 'student', v_prefs) then
        v_rendered := private.resolve_and_render_in_app_template(
          v_event.institute_id, 'student.batch_assignment_changed',
          jsonb_build_object(
            'institute_name', coalesce(v_inst_name, ''),
            'student_name', coalesce(v_student_name, ''),
            'course_name', coalesce(v_course_name, ''),
            'batch_name', coalesce(v_batch_name, '')
          ),
          'Batch updated', 'Your batch assignment has changed.'
        );
        insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data)
        values (v_event.institute_id,v_student_id,'batch_assignment_changed',v_rendered->>'title',v_rendered->>'message',v_event_key,
          jsonb_build_object('resource_type','student_batch_assignment','resource_id',v_event.aggregate_id,'action','view'))
        on conflict (institute_id,student_id,event_key) where student_id is not null do nothing;
      end if;
    end if;
  end if;

  update public.shared_outbox_events set status='processed',locked_by=null,locked_until=null,
    processed_at=clock_timestamp(),last_error=null
  where id=p_event_id and status='processing' and locked_by=p_worker_id
    and fencing_token=p_fencing_token and locked_until>clock_timestamp();
  return found;
end;
$$;

revoke all on function public.service_handle_student_lifecycle_notification(uuid,text,bigint) from public, anon, authenticated;
grant execute on function public.service_handle_student_lifecycle_notification(uuid,text,bigint) to service_role;

-- ----------------------------------------------------------------------------
-- 5. Wire service_handle_fee_communication_event to template rendering
-- ----------------------------------------------------------------------------

create or replace function public.service_handle_fee_communication_event(
  p_event_id uuid, p_worker_id text, p_fencing_token bigint
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event public.shared_outbox_events%rowtype;
  v_occurrence public.communication_reminder_occurrences%rowtype;
  v_reason text;
  v_agreement_id uuid;
  v_student_id uuid;
  v_inst_name text;
  v_student_name text;
  v_prefs jsonb;
  v_policy jsonb;
  v_has_in_app boolean := false;
  v_has_external boolean := false;
  v_type text;
  v_title text;
  v_message text;
  v_rendered jsonb;
  v_event_key text;
  v_installment public.student_fee_installments%rowtype;
  v_student public.students%rowtype;
  v_open numeric(14,2);
  v_agr_open numeric(14,2);
  v_amount numeric(14,2);
  v_receipt_number text;
  v_channels jsonb;
  v_categories jsonb;
begin
  select * into v_event from public.shared_outbox_events where id = p_event_id for update;
  if not found or v_event.status <> 'processing'
     or v_event.event_type not in (
       'fees.agreement_available','fees.installment_due_date_changed',
       'fees.payment_confirmed','fees.receipt_available',
       'fees.adjustment_applied','fees.refund_processed',
       'fees.installment_reminder_due'
     )
     or v_event.event_version <> 1 or v_event.locked_by <> p_worker_id
     or (v_event.event_type = 'fees.agreement_available' and v_event.aggregate_type <> 'student_fee_agreement')
     or (v_event.event_type = 'fees.installment_due_date_changed' and v_event.aggregate_type <> 'student_fee_installment')
     or (v_event.event_type = 'fees.payment_confirmed' and v_event.aggregate_type <> 'student_fee_payment')
     or (v_event.event_type = 'fees.receipt_available' and v_event.aggregate_type <> 'student_fee_receipt')
     or (v_event.event_type = 'fees.adjustment_applied' and v_event.aggregate_type <> 'student_fee_adjustment')
     or (v_event.event_type = 'fees.refund_processed' and v_event.aggregate_type <> 'student_fee_refund')
     or (v_event.event_type = 'fees.installment_reminder_due' and v_event.aggregate_type <> 'student_fee_installment')
     or v_event.fencing_token <> p_fencing_token or v_event.locked_until <= clock_timestamp() then
    return false;
  end if;

  select name into v_inst_name from public.institutes where id = v_event.institute_id;

  if v_event.event_type = 'fees.installment_reminder_due' then
    select * into v_occurrence from public.communication_reminder_occurrences o
    where o.institute_id = v_event.institute_id
      and o.occurrence_key = substring(v_event.idempotency_key from '^fee_reminder:(.*)$')
      and o.resource_id = v_event.aggregate_id
      and o.status = 'queued'
    for update;

    if found then
      v_reason := private.fee_installment_reminder_ineligibility(
        v_occurrence.institute_id, v_occurrence.resource_id,
        v_occurrence.reminder_category, v_occurrence.deadline_revision, v_occurrence.interval_key
      );
      if v_reason is not null then
        update public.communication_reminder_occurrences
        set status = 'suppressed', reason_code = v_reason
        where id = v_occurrence.id;
      else
        select channels, categories into v_channels, v_categories
        from public.communication_settings where institute_id = v_event.institute_id;
        v_policy := private.effective_reminder_policy(v_event.institute_id, v_occurrence.reminder_category);
        v_has_in_app := coalesce(v_policy -> 'channels', '[]'::jsonb) ? 'in_app';
        v_has_external := coalesce(v_policy -> 'channels', '[]'::jsonb) - 'in_app' <> '[]'::jsonb;

        if coalesce((v_channels ->> 'in_app')::boolean, true) is not true
           or coalesce((v_categories ->> 'fees')::boolean, true) is not true then
          update public.communication_reminder_occurrences
          set status = 'suppressed', reason_code = 'CHANNEL_OR_CATEGORY_DISABLED'
          where id = v_occurrence.id;
        elsif v_has_external and not v_has_in_app then
          raise exception 'FEE_EXTERNAL_DELIVERY_NOT_IMPLEMENTED' using errcode = '0A000';
        elsif not (coalesce(v_policy -> 'recipients', '[]'::jsonb) ? 'student') then
          update public.communication_reminder_occurrences
          set status = 'suppressed', reason_code = 'TARGET_DISABLED'
          where id = v_occurrence.id;
        else
          select * into v_installment from public.student_fee_installments
          where institute_id = v_event.institute_id and id = v_event.aggregate_id;
          select greatest(v_installment.amount - coalesce(sum(case when a.entry_type = 'allocation' then a.amount else -a.amount end), 0), 0)
            into v_open
          from public.student_fee_payment_allocations a
          where a.institute_id = v_event.institute_id and a.installment_id = v_event.aggregate_id;
          v_agr_open := coalesce(private.fee_agreement_open_balance(v_event.institute_id, v_installment.fee_agreement_id), 0);
          v_open := least(coalesce(v_open, v_installment.amount), v_agr_open);

          if v_open <= 0 then
            update public.communication_reminder_occurrences
            set status = 'suppressed', reason_code = 'INSTALLMENT_SETTLED'
            where id = v_occurrence.id;
          else
            select e.student_id, a.id into v_student_id, v_agreement_id
            from public.student_fee_agreements a
            join public.student_enrollments e on e.institute_id = a.institute_id and e.id = a.enrollment_id
              and e.status in ('active', 'on_hold')
            join public.students s on s.institute_id = e.institute_id and s.id = e.student_id
              and s.status = 'active' and s.auth_id is not null
            where a.institute_id = v_event.institute_id and a.id = v_installment.fee_agreement_id;

            if v_student_id is not null then
              select * into v_student from public.students where institute_id = v_event.institute_id and id = v_student_id;
              if private.recipient_allows_in_app(v_student.notification_preferences, 'fees') then
                v_event_key := 'fee_installment_reminder:' || v_occurrence.occurrence_key || ':' || v_student_id::text;
                v_title := case
                  when v_occurrence.reminder_category = 'fee_overdue' then 'Overdue fee installment'
                  when v_occurrence.interval_key = 'on_due_date' then 'Fee installment due today'
                  else 'Fee installment reminder'
                end;
                v_message := case
                  when v_occurrence.reminder_category = 'fee_overdue'
                    then 'Your fee installment of INR ' || v_open::text || ' was due on ' || v_installment.due_date::text || ' and is overdue.'
                  when v_occurrence.interval_key = 'on_due_date'
                    then 'Your fee installment of INR ' || v_open::text || ' is due today (' || v_installment.due_date::text || ').'
                  else 'Your fee installment of INR ' || v_open::text || ' is due on ' || v_installment.due_date::text || '.'
                end;
                v_rendered := private.resolve_and_render_in_app_template(
                  v_event.institute_id, 'fees.installment_reminder_due',
                  jsonb_build_object(
                    'institute_name', coalesce(v_inst_name, ''),
                    'student_name', coalesce(v_student.first_name, ''),
                    'outstanding_amount', 'INR ' || v_open::text,
                    'due_date', v_installment.due_date::text
                  ),
                  v_title, v_message, true
                );
                insert into public.institute_notifications(institute_id, student_id, notification_type, title, message, event_key, action_data)
                values(v_event.institute_id, v_student_id, 'fee_installment_reminder', v_rendered->>'title', v_rendered->>'message', v_event_key,
                  jsonb_build_object('resource_type', 'fee_agreement', 'resource_id', v_agreement_id, 'action', 'view'))
                on conflict (institute_id, student_id, event_key) where student_id is not null do nothing;

                update public.communication_reminder_occurrences
                set status = 'dispatched',
                    reason_code = case when v_has_external then 'DISPATCHED_IN_APP_ONLY' else 'DISPATCHED_IN_APP' end
                where id = v_occurrence.id;
              else
                update public.communication_reminder_occurrences
                set status = 'suppressed', reason_code = 'PREFERENCE_DISABLED'
                where id = v_occurrence.id;
              end if;
            else
              update public.communication_reminder_occurrences
              set status = 'suppressed', reason_code = 'RECIPIENT_UNAVAILABLE'
              where id = v_occurrence.id;
            end if;
          end if;
        end if;
      end if;
    end if;
  else
    v_policy := private.effective_event_policy(v_event.institute_id, v_event.event_type);
    v_has_in_app := coalesce(v_policy -> 'channels', '[]'::jsonb) ? 'in_app';
    v_has_external := coalesce(v_policy -> 'channels', '[]'::jsonb) - 'in_app' <> '[]'::jsonb;
    if coalesce((v_policy ->> 'enabled')::boolean, false) and v_has_external and not v_has_in_app then
      raise exception 'FEE_EXTERNAL_DELIVERY_NOT_IMPLEMENTED' using errcode = '0A000';
    end if;

    if v_event.event_type = 'fees.agreement_available' then
      select id into v_agreement_id from public.student_fee_agreements
      where institute_id = v_event.institute_id and id = v_event.aggregate_id;
      v_type := 'fee_agreement_available';
      v_title := 'Fee agreement available';
      v_message := 'Your fee agreement is available.';
      v_event_key := 'fee_agreement:' || v_event.aggregate_id::text;
    elsif v_event.event_type = 'fees.installment_due_date_changed' then
      select * into v_installment from public.student_fee_installments
      where institute_id = v_event.institute_id and id = v_event.aggregate_id;
      if found and v_installment.superseded_at is null then
        v_agreement_id := v_installment.fee_agreement_id;
        v_type := 'installment_due_date_changed';
        v_title := 'Installment due date changed';
        v_message := 'Your fee installment due date has been updated to ' || v_installment.due_date::text || '.';
        v_event_key := 'installment_due:' || v_installment.id::text || ':' || v_installment.due_date::text;
      else
        update public.shared_outbox_events set status = 'processed', locked_by = null, locked_until = null, processed_at = clock_timestamp(), last_error = null
        where id = p_event_id and status = 'processing' and locked_by = p_worker_id and fencing_token = p_fencing_token and locked_until > clock_timestamp();
        return found;
      end if;
    elsif v_event.event_type = 'fees.payment_confirmed' then
      select p.fee_agreement_id, p.amount into v_agreement_id, v_amount
      from public.student_fee_payments p where p.institute_id = v_event.institute_id and p.id = v_event.aggregate_id;
      v_type := 'payment_confirmed'; v_title := 'Payment confirmed'; v_message := 'Your payment has been recorded.'; v_event_key := 'payment_confirmed:' || v_event.aggregate_id::text;
    elsif v_event.event_type = 'fees.receipt_available' then
      select p.fee_agreement_id, p.amount, r.receipt_number into v_agreement_id, v_amount, v_receipt_number
      from public.student_fee_receipts r
      join public.student_fee_payments p on p.institute_id = r.institute_id and p.id = r.payment_id
      where r.institute_id = v_event.institute_id and r.id = v_event.aggregate_id;
      v_type := 'receipt_available'; v_title := 'Receipt available'; v_message := 'A payment receipt is available.'; v_event_key := 'receipt_available:' || v_event.aggregate_id::text;
    elsif v_event.event_type = 'fees.adjustment_applied' then
      select fee_agreement_id, amount into v_agreement_id, v_amount
      from public.student_fee_adjustments where institute_id = v_event.institute_id and id = v_event.aggregate_id;
      v_type := 'fee_adjustment_applied'; v_title := 'Fee adjustment applied'; v_message := 'A fee agreement adjustment has been recorded.'; v_event_key := 'fee_adjustment:' || v_event.aggregate_id::text;
    else
      select fee_agreement_id, amount into v_agreement_id, v_amount
      from public.student_fee_refunds where institute_id = v_event.institute_id and id = v_event.aggregate_id;
      v_type := 'fee_refund_processed'; v_title := 'Refund processed'; v_message := 'A refund has been recorded.'; v_event_key := 'fee_refund:' || v_event.aggregate_id::text;
    end if;
    if v_agreement_id is null then raise exception 'FEE_COMMUNICATION_AGGREGATE_NOT_FOUND' using errcode = 'P0002'; end if;

    if v_has_in_app then
      select e.student_id, s.first_name, s.notification_preferences into v_student_id, v_student_name, v_prefs
        from public.student_fee_agreements a
        join public.student_enrollments e on e.institute_id = a.institute_id and e.id = a.enrollment_id
        join public.students s on s.institute_id = e.institute_id and s.id = e.student_id and s.status = 'active' and s.auth_id is not null
        where a.institute_id = v_event.institute_id and a.id = v_agreement_id;
      if v_student_id is not null
         and private.is_in_app_recipient_eligible(v_event.institute_id, v_event.event_type, 'fees', 'student', v_prefs) then
        v_rendered := private.resolve_and_render_in_app_template(
          v_event.institute_id, v_event.event_type,
          jsonb_build_object(
            'institute_name', coalesce(v_inst_name, ''),
            'student_name', coalesce(v_student_name, ''),
            'payment_amount', case when v_amount is not null then 'INR ' || v_amount::text else '' end,
            'refund_amount', case when v_event.event_type = 'fees.refund_processed' and v_amount is not null then 'INR ' || v_amount::text else '' end,
            'receipt_number', coalesce(v_receipt_number, ''),
            'due_date', case when v_installment.id is not null then v_installment.due_date::text else '' end
          ),
          v_title, v_message,
          v_event.event_type in ('fees.payment_confirmed','fees.receipt_available','fees.adjustment_applied','fees.refund_processed')
        );
        insert into public.institute_notifications(institute_id, student_id, notification_type, title, message, event_key, action_data)
        values(v_event.institute_id, v_student_id, v_type, v_rendered->>'title', v_rendered->>'message', v_event_key,
          jsonb_build_object('resource_type', 'fee_agreement', 'resource_id', v_agreement_id, 'action', 'view'))
        on conflict do nothing;
      end if;
    end if;
  end if;

  update public.shared_outbox_events set status = 'processed', locked_by = null, locked_until = null, processed_at = clock_timestamp(), last_error = null
  where id = p_event_id and status = 'processing' and locked_by = p_worker_id and fencing_token = p_fencing_token and locked_until > clock_timestamp();
  return found;
end;
$$;

revoke all on function public.service_handle_fee_communication_event(uuid, text, bigint) from public, anon, authenticated;
grant execute on function public.service_handle_fee_communication_event(uuid, text, bigint) to service_role;

-- ----------------------------------------------------------------------------
-- 6. Wire service_handle_academic_communication_event to template rendering
--    for all key academic/exam/ranking/reward events while preserving every
--    COM-BE-29, COM-BE-30, COM-BE-31, and COM-BE-32 rule.
-- ----------------------------------------------------------------------------

create or replace function public.service_handle_academic_communication_event(p_event_id uuid,p_worker_id text,p_fencing_token bigint)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  v_event public.shared_outbox_events%rowtype; v_policy jsonb; v_student_id uuid; v_member_id uuid; v_record_id uuid; v_session_id uuid;
  v_lecture public.academic_lectures%rowtype; v_exam public.academic_exams%rowtype; v_holiday public.academic_holidays%rowtype;
  v_assignment public.academic_assignments%rowtype; v_subject_name text; v_inst_name text;
  v_occurrence public.communication_reminder_occurrences%rowtype;
  v_occ_found boolean := false;
  v_reval jsonb;
  v_tz text;
  v_exam_start timestamptz;
  v_dispatched_count integer := 0;
  v_eligible_roster_count integer := 0;
  v_pending_submission_count integer := 0;
  v_prefs jsonb;
  v_has_in_app boolean := false; v_has_external boolean := false;
  v_send_student boolean := false; v_send_member boolean := false;
  v_type text; v_title text; v_message text; v_rendered jsonb; v_key text; v_action_type text; v_action_id uuid; v_revision text; v_category text;
  v_reason_code text;
  v_branch_token text;
  v_old_branch_id uuid;
  v_new_branch_id uuid;
  v_award public.academic_exam_reward_awards%rowtype;
  v_reward public.academic_exam_rewards%rowtype;
  v_ranking public.academic_exam_rankings%rowtype;
begin
  select * into v_event from public.shared_outbox_events where id=p_event_id for update;
  if not found or v_event.status<>'processing' or v_event.event_version<>1 or v_event.locked_by<>p_worker_id
    or v_event.fencing_token<>p_fencing_token or v_event.locked_until<=clock_timestamp()
    or v_event.event_type not in (
      'attendance.absence_finalized','attendance.corrected',
      'academic.lecture_rescheduled','academic.lecture_cancelled','academic.holiday_changed',
      'academic.material_published','academic.assignment_published','academic.assignment_approaching',
      'academic.assignment_deadline_changed','academic.assignment_evaluated',
      'exam.scheduled','exam.approaching','exam.schedule_changed','exam.cancelled',
      'exam.results_published','exam.results_corrected',
      'ranking.published','reward.status_changed'
    ) then return false; end if;

  select name, timezone into v_inst_name, v_tz from public.institutes where id = v_event.institute_id;

  if v_event.event_type = 'exam.approaching' then
    v_policy := private.effective_reminder_policy(v_event.institute_id, 'exam_schedule');
    select * into v_occurrence from public.communication_reminder_occurrences o
    where o.institute_id = v_event.institute_id
      and o.occurrence_key = substring(v_event.idempotency_key from '^exam_reminder:(.*)$')
      and o.resource_id = v_event.aggregate_id
      and o.status = 'queued'
    for update;
    v_occ_found := found;
    if v_occ_found then
      v_reval := public.service_revalidate_exam_reminder(
        v_occurrence.institute_id, v_occurrence.resource_id,
        v_occurrence.deadline_revision, v_occurrence.interval_key, v_occurrence.scheduled_for
      );
      if coalesce((v_reval ->> 'relevant')::boolean, false) is not true then
        update public.communication_reminder_occurrences
        set status = 'suppressed', reason_code = coalesce(v_reval ->> 'reason_code', 'EXAM_INELIGIBLE')
        where id = v_occurrence.id;
        update public.shared_outbox_events set status='processed',locked_by=null,locked_until=null,processed_at=clock_timestamp(),last_error=null where id=p_event_id;
        return true;
      end if;
    end if;
  elsif v_event.event_type = 'academic.assignment_approaching' then
    v_policy := private.effective_reminder_policy(v_event.institute_id, 'assignment_deadline');
    select * into v_occurrence from public.communication_reminder_occurrences o
    where o.institute_id = v_event.institute_id
      and o.occurrence_key = substring(v_event.idempotency_key from '^assignment_reminder:(.*)$')
      and o.resource_id = v_event.aggregate_id
      and o.status = 'queued'
    for update;
    v_occ_found := found;
    if v_occ_found then
      v_reval := public.service_revalidate_assignment_reminder(
        v_occurrence.institute_id, v_occurrence.resource_id,
        v_occurrence.deadline_revision, v_occurrence.interval_key, v_occurrence.scheduled_for
      );
      if coalesce((v_reval ->> 'relevant')::boolean, false) is not true then
        update public.communication_reminder_occurrences
        set status = 'suppressed', reason_code = coalesce(v_reval ->> 'reason_code', 'ASSIGNMENT_INELIGIBLE')
        where id = v_occurrence.id;
        update public.shared_outbox_events set status='processed',locked_by=null,locked_until=null,processed_at=clock_timestamp(),last_error=null where id=p_event_id;
        return true;
      end if;
    end if;
  else
    v_policy := private.effective_event_policy(v_event.institute_id, v_event.event_type);
  end if;

  if not coalesce((v_policy->>'enabled')::boolean,false) then
    if v_occ_found then
      update public.communication_reminder_occurrences set status='suppressed', reason_code='REMINDER_DISABLED' where id=v_occurrence.id;
    end if;
    update public.shared_outbox_events set status='processed',locked_by=null,locked_until=null,processed_at=clock_timestamp(),last_error=null where id=p_event_id;
    return true;
  end if;

  v_has_in_app := coalesce(v_policy->'channels','[]'::jsonb) ? 'in_app';
  v_has_external := coalesce(v_policy->'channels','[]'::jsonb)-'in_app'<>'[]'::jsonb;
  if v_has_external and not v_has_in_app then
    raise exception 'ACADEMIC_EXTERNAL_DELIVERY_NOT_IMPLEMENTED' using errcode='0A000';
  end if;

  v_category := case
    when v_event.event_type like 'attendance.%' then 'attendance'
    when v_event.event_type like 'exam.%' or v_event.event_type in ('ranking.published', 'reward.status_changed') then 'exam'
    else 'academic'
  end;
  v_send_student := coalesce(v_policy->'recipients','[]'::jsonb) ? 'student';
  v_send_member := coalesce(v_policy->'recipients','[]'::jsonb) ? 'member';

  if not v_has_in_app
    or not coalesce((select (channels->>'in_app')::boolean from public.communication_settings where institute_id=v_event.institute_id),true)
    or not coalesce((select (categories->>v_category)::boolean from public.communication_settings where institute_id=v_event.institute_id),true)
    or (not v_send_student and not v_send_member) then
    if v_occ_found then
      update public.communication_reminder_occurrences set status='suppressed', reason_code='CHANNEL_OR_CATEGORY_DISABLED' where id=v_occurrence.id;
    end if;
    update public.shared_outbox_events set status='processed',locked_by=null,locked_until=null,processed_at=clock_timestamp(),last_error=null where id=p_event_id;
    return true;
  end if;

  if v_event.event_type = 'ranking.published' and v_send_student then
    select r.* into v_ranking
    from public.academic_exam_rankings r
    join public.academic_exams x
      on x.institute_id = r.institute_id and x.id = r.exam_id
     and x.purpose <> 'practice' and x.results_published_at is not null and x.status = 'completed'
    where r.institute_id = v_event.institute_id
      and r.id = v_event.aggregate_id
      and r.status = 'finalized';

    if found then
      select * into v_exam from public.academic_exams
      where institute_id = v_ranking.institute_id and id = v_ranking.exam_id;
      v_rendered := private.resolve_and_render_in_app_template(
        v_event.institute_id, 'ranking.published',
        jsonb_build_object('institute_name', coalesce(v_inst_name, ''), 'exam_name', v_exam.name),
        v_exam.name, 'An examination ranking is available.'
      );
      for v_student_id, v_prefs in
        select distinct e.student_id, s.notification_preferences
        from public.academic_exam_ranking_entries re
        join public.student_enrollments e
          on e.institute_id = re.institute_id and e.id = re.enrollment_id
        join public.students s
          on s.institute_id = e.institute_id and s.id = e.student_id
         and s.status = 'active' and s.auth_id is not null
        where re.institute_id = v_ranking.institute_id
          and re.ranking_id = v_ranking.id
          and re.student_id = e.student_id
      loop
        if private.recipient_allows_in_app(v_prefs, 'exam') then
          insert into public.institute_notifications(
            institute_id, student_id, notification_type, title, message, event_key, action_data
          ) values (
            v_event.institute_id, v_student_id, 'ranking_published',
            v_rendered ->> 'title', v_rendered ->> 'message',
            'ranking_published:' || v_ranking.id::text || ':' || v_student_id::text,
            jsonb_build_object('resource_type', 'academic_exam', 'resource_id', v_exam.id, 'action', 'view')
          ) on conflict do nothing;
        end if;
      end loop;
    end if;

  elsif v_event.event_type = 'reward.status_changed' and v_send_student then
    select * into v_award
    from public.academic_exam_reward_awards
    where institute_id = v_event.institute_id and id = v_event.aggregate_id;

    if found and v_award.status in ('confirmed', 'distributed') then
      select rw.* into v_reward
      from public.academic_exam_rewards rw
      join public.academic_exams x
        on x.institute_id = rw.institute_id and x.id = rw.exam_id
       and x.purpose <> 'practice' and x.results_published_at is not null
      where rw.institute_id = v_award.institute_id
        and rw.id = v_award.reward_id
        and rw.status = 'published';

      if found then
        select re.student_id, s.notification_preferences into v_student_id, v_prefs
        from public.academic_exam_ranking_entries re
        join public.students s
          on s.institute_id = re.institute_id and s.id = re.student_id
         and s.status = 'active' and s.auth_id is not null
        where re.institute_id = v_award.institute_id
          and re.ranking_id = v_award.ranking_id
          and re.id = v_award.ranking_entry_id;

        if v_student_id is not null and private.recipient_allows_in_app(v_prefs, 'exam') then
          v_rendered := private.resolve_and_render_in_app_template(
            v_event.institute_id, 'reward.status_changed',
            jsonb_build_object('institute_name', coalesce(v_inst_name, ''), 'reward_name', v_reward.name),
            v_reward.name, 'Your examination reward status has been updated.'
          );
          insert into public.institute_notifications(
            institute_id, student_id, notification_type, title, message, event_key, action_data
          ) values (
            v_event.institute_id, v_student_id, 'reward_updated',
            v_rendered ->> 'title', v_rendered ->> 'message',
            'reward_status:' || v_award.id::text || ':' || v_award.status,
            jsonb_build_object('resource_type', 'academic_exam_reward', 'resource_id', v_reward.id, 'action', 'view')
          ) on conflict do nothing;
        end if;
      end if;
    end if;

  elsif v_event.event_type = 'academic.assignment_approaching' and v_send_student then
    select * into v_assignment from public.academic_assignments where institute_id=v_event.institute_id and id=v_event.aggregate_id;
    if found and v_assignment.status = 'published' and v_assignment.due_at is not null then
      if v_assignment.subject_id is not null then
        select s.name into v_subject_name from public.academic_subjects s where s.institute_id=v_assignment.institute_id and s.id=v_assignment.subject_id;
      end if;
      v_title := case when v_occ_found and v_occurrence.interval_key = 'before_24h' then 'Assignment due tomorrow' else 'Assignment deadline reminder' end;
      v_message := v_assignment.title
        || case when v_subject_name is not null and btrim(v_subject_name) <> '' then ' (' || btrim(v_subject_name) || ')' else '' end
        || ' is due on ' || to_char(v_assignment.due_at at time zone v_tz, 'YYYY-MM-DD HH24:MI') || ' (' || v_tz || '). Submit your assignment before the deadline.';
      v_rendered := private.resolve_and_render_in_app_template(
        v_event.institute_id, 'academic.assignment_approaching',
        jsonb_build_object(
          'institute_name', coalesce(v_inst_name, ''),
          'assignment_title', v_assignment.title,
          'subject_name', coalesce(v_subject_name, ''),
          'due_at', to_char(v_assignment.due_at at time zone v_tz, 'YYYY-MM-DD HH24:MI') || ' (' || v_tz || ')'
        ),
        v_title, v_message, true
      );

      for v_student_id, v_prefs in
        select distinct e.student_id, s.notification_preferences
        from public.academic_assignment_targets t
        join public.student_enrollments e
          on e.institute_id = t.institute_id
         and e.status in ('active', 'on_hold')
         and (
           (t.enrollment_id is not null and t.enrollment_id = e.id)
           or (
             t.batch_id is not null
             and exists (
               select 1 from public.student_batch_assignments ba
               where ba.institute_id = e.institute_id
                 and ba.enrollment_id = e.id
                 and ba.batch_id = t.batch_id
                 and ba.start_date <= (clock_timestamp() at time zone v_tz)::date
                 and (ba.end_date is null or ba.end_date >= (clock_timestamp() at time zone v_tz)::date)
             )
           )
         )
        join public.students s on s.institute_id = e.institute_id and s.id = e.student_id and s.status = 'active'
        where t.institute_id = v_event.institute_id and t.assignment_id = v_assignment.id
          and not exists (
            select 1 from public.academic_student_assignment_submissions sub
            where sub.institute_id = v_assignment.institute_id
              and sub.assignment_id = v_assignment.id
              and sub.enrollment_id = e.id
              and sub.status in ('submitted', 'evaluated')
          )
      loop
        v_pending_submission_count := v_pending_submission_count + 1;
        if exists (select 1 from public.students st where st.institute_id = v_event.institute_id and st.id = v_student_id and st.auth_id is not null)
           and private.recipient_allows_in_app(v_prefs, 'academic') then
          v_key := 'assignment_deadline:' || v_event.id::text || ':' || v_student_id::text;
          insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data)
          values(v_event.institute_id,v_student_id,'assignment_deadline_reminder',v_rendered->>'title',v_rendered->>'message',v_key,jsonb_build_object('resource_type','academic_assignment','resource_id',v_assignment.id,'action','view'))
          on conflict do nothing;
          v_dispatched_count := v_dispatched_count + 1;
        end if;
      end loop;

      if v_occ_found then
        if v_dispatched_count > 0 then
          update public.communication_reminder_occurrences
          set status='dispatched',
              reason_code=case when v_has_external then 'DISPATCHED_IN_APP_ONLY' else 'DISPATCHED_IN_APP' end
          where id=v_occurrence.id;
        elsif v_pending_submission_count = 0 then
          select count(*) into v_eligible_roster_count
          from public.academic_assignment_targets t
          join public.student_enrollments e on e.institute_id = t.institute_id and e.status in ('active','on_hold')
            and (
              (t.enrollment_id is not null and t.enrollment_id = e.id)
              or (t.batch_id is not null and exists (
                select 1 from public.student_batch_assignments ba
                where ba.institute_id = e.institute_id and ba.enrollment_id = e.id and ba.batch_id = t.batch_id
                  and ba.start_date <= (clock_timestamp() at time zone v_tz)::date
                  and (ba.end_date is null or ba.end_date >= (clock_timestamp() at time zone v_tz)::date)
              ))
            )
          where t.institute_id = v_event.institute_id and t.assignment_id = v_assignment.id;
          update public.communication_reminder_occurrences
          set status='suppressed',
              reason_code=case when v_eligible_roster_count > 0 then 'ALL_SUBMITTED' else 'RECIPIENT_UNAVAILABLE' end
          where id=v_occurrence.id;
        else
          update public.communication_reminder_occurrences
          set status='suppressed', reason_code='RECIPIENT_UNAVAILABLE'
          where id=v_occurrence.id;
        end if;
      end if;
    elsif v_occ_found then
      update public.communication_reminder_occurrences
      set status='suppressed', reason_code='ASSIGNMENT_NOT_PUBLISHED'
      where id=v_occurrence.id;
    end if;

  elsif v_event.event_type in ('attendance.absence_finalized','attendance.corrected') and v_send_student then
    if v_event.event_type='attendance.absence_finalized' then v_record_id:=v_event.aggregate_id;
    else select attendance_record_id into v_record_id from public.academic_attendance_events where institute_id=v_event.institute_id and id=v_event.aggregate_id; end if;
    select a.attendance_session_id,e.student_id,st.notification_preferences into v_session_id,v_student_id,v_prefs
      from public.academic_student_attendance a join public.academic_attendance_sessions s on s.institute_id=a.institute_id and s.id=a.attendance_session_id and s.status='finalized'
      join public.student_batch_assignments ba on ba.institute_id=a.institute_id and ba.id=a.batch_assignment_id
      join public.student_enrollments e on e.institute_id=ba.institute_id and e.id=ba.enrollment_id and e.status in ('active','on_hold')
      join public.students st on st.institute_id=e.institute_id and st.id=e.student_id and st.status='active' and st.auth_id is not null
      where a.institute_id=v_event.institute_id and a.id=v_record_id
        and (s.lecture_id is null or exists(select 1 from public.academic_lectures l where l.institute_id=s.institute_id and l.id=s.lecture_id and l.status<>'cancelled'))
        and (v_event.event_type='attendance.corrected' or a.status='absent');
    if v_student_id is not null and private.recipient_allows_in_app(v_prefs, 'attendance') then
      if v_event.event_type='attendance.absence_finalized' then v_type:='attendance_absent'; v_title:='Absence recorded'; v_message:='An absence was recorded for a finalized attendance session.'; v_key:='attendance_absent:'||v_record_id::text||':'||(v_event.payload->>'revision');
      else v_type:='attendance_corrected'; v_title:='Attendance corrected'; v_message:='Your attendance record was corrected.'; v_key:='attendance_corrected:'||v_event.aggregate_id::text; end if;
      v_rendered := private.resolve_and_render_in_app_template(
        v_event.institute_id, v_event.event_type,
        jsonb_build_object('institute_name', coalesce(v_inst_name, '')),
        v_title, v_message, true
      );
      v_action_type:='academic_attendance'; v_action_id:=v_session_id;
      insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data)
      values(v_event.institute_id,v_student_id,v_type,v_rendered->>'title',v_rendered->>'message',v_key,jsonb_build_object('resource_type',v_action_type,'resource_id',v_action_id,'action','view')) on conflict do nothing;
    end if;

  elsif v_event.event_type='academic.material_published' and v_send_student then
    if exists(select 1 from public.academic_materials m where m.institute_id=v_event.institute_id and m.id=v_event.aggregate_id and m.status='published' and mod(floor(extract(epoch from m.updated_at)*1000)::bigint,2147483647)=(v_event.payload->>'revision')::bigint) then
      for v_student_id, v_prefs in select distinct e.student_id, s.notification_preferences from public.academic_material_targets t join public.student_enrollments e on e.institute_id=t.institute_id and e.status in ('active','on_hold') and ((t.course_id is not null and e.course_id=t.course_id) or (t.batch_id is not null and exists(select 1 from public.student_batch_assignments ba where ba.institute_id=e.institute_id and ba.enrollment_id=e.id and ba.batch_id=t.batch_id and ba.start_date<=(clock_timestamp() at time zone v_tz)::date and (ba.end_date is null or ba.end_date>=(clock_timestamp() at time zone v_tz)::date)))) join public.students s on s.institute_id=e.institute_id and s.id=e.student_id and s.status='active' and s.auth_id is not null where t.institute_id=v_event.institute_id and t.material_id=v_event.aggregate_id
      loop
        v_key:='material_published:'||v_event.aggregate_id::text||':'||v_student_id::text;
        if private.recipient_allows_in_app(v_prefs, 'academic') then
          insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data)
          select v_event.institute_id,v_student_id,'academic_material_published',m.title,'New academic material is available.',v_key,jsonb_build_object('resource_type','academic_material','resource_id',m.id,'action','view')
          from public.academic_materials m where m.institute_id=v_event.institute_id and m.id=v_event.aggregate_id on conflict do nothing;
        end if;
      end loop;
    end if;

  elsif v_event.event_type in ('academic.assignment_published','academic.assignment_deadline_changed') and v_send_student then
    if exists(select 1 from public.academic_assignments a where a.institute_id=v_event.institute_id and a.id=v_event.aggregate_id and a.status in ('published','closed') and (v_event.event_type<>'academic.assignment_deadline_changed' or (case when a.due_at is null then 0 else mod(floor(extract(epoch from a.due_at)*1000)::bigint,2147483647) end)=(v_event.payload->>'revision')::bigint)) then
      for v_student_id, v_prefs in select distinct e.student_id, s.notification_preferences from public.academic_assignment_targets t join public.student_enrollments e on e.institute_id=t.institute_id and e.status in ('active','on_hold') and ((t.enrollment_id is not null and t.enrollment_id=e.id) or (t.batch_id is not null and exists(select 1 from public.student_batch_assignments ba where ba.institute_id=e.institute_id and ba.enrollment_id=e.id and ba.batch_id=t.batch_id and ba.start_date<=(clock_timestamp() at time zone v_tz)::date and (ba.end_date is null or ba.end_date>=(clock_timestamp() at time zone v_tz)::date)))) join public.students s on s.institute_id=e.institute_id and s.id=e.student_id and s.status='active' and s.auth_id is not null where t.institute_id=v_event.institute_id and t.assignment_id=v_event.aggregate_id
      loop
        if v_event.event_type='academic.assignment_published' then v_type:='assignment_published'; v_key:='assignment_published:'||v_event.aggregate_id::text||':'||v_student_id::text; v_message:='A new assignment is available.'; else v_type:='assignment_deadline_changed'; v_key:='assignment_deadline:'||v_event.aggregate_id::text||':'||coalesce((select a.due_at::text from public.academic_assignments a where a.institute_id=v_event.institute_id and a.id=v_event.aggregate_id),'none')||':'||v_student_id::text; v_message:='An assignment deadline has changed.'; end if;
        if private.recipient_allows_in_app(v_prefs, 'academic') then
          insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data)
          select v_event.institute_id,v_student_id,v_type,a.title,v_message,v_key,jsonb_build_object('resource_type','academic_assignment','resource_id',a.id,'action','view')
          from public.academic_assignments a where a.institute_id=v_event.institute_id and a.id=v_event.aggregate_id on conflict do nothing;
        end if;
      end loop;
    end if;

  elsif v_event.event_type='academic.assignment_evaluated' and v_send_student then
    select e.student_id, s.notification_preferences into v_student_id, v_prefs from public.academic_student_assignment_submissions sub join public.student_enrollments e on e.institute_id=sub.institute_id and e.id=sub.enrollment_id join public.students s on s.institute_id=e.institute_id and s.id=e.student_id and s.status='active' and s.auth_id is not null where sub.institute_id=v_event.institute_id and sub.id=v_event.aggregate_id and mod(floor(extract(epoch from sub.evaluated_at)*1000)::bigint,2147483647)=(v_event.payload->>'revision')::bigint and sub.status in ('evaluated','returned');
    if v_student_id is not null and private.recipient_allows_in_app(v_prefs, 'academic') then
      insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data)
      select v_event.institute_id,v_student_id,'assignment_evaluated',a.title,'Assignment feedback is available.','assignment_evaluated:'||v_event.aggregate_id::text||':'||(select sub.evaluated_at::text from public.academic_student_assignment_submissions sub where sub.institute_id=v_event.institute_id and sub.id=v_event.aggregate_id),jsonb_build_object('resource_type','academic_assignment','resource_id',a.id,'action','view')
      from public.academic_student_assignment_submissions sub join public.academic_assignments a on a.institute_id=sub.institute_id and a.id=sub.assignment_id where sub.institute_id=v_event.institute_id and sub.id=v_event.aggregate_id on conflict do nothing;
    end if;

  elsif v_event.event_type like 'academic.lecture_%' then
    select * into v_lecture from public.academic_lectures where institute_id=v_event.institute_id and id=v_event.aggregate_id;
    if found and (v_event.event_type='academic.lecture_cancelled' and v_lecture.status='cancelled'
      or v_event.event_type='academic.lecture_rescheduled' and v_lecture.status<>'cancelled' and mod(floor(extract(epoch from v_lecture.updated_at)*1000)::bigint,2147483647)=(v_event.payload->>'revision')::bigint) then
      v_type:=case when v_event.event_type='academic.lecture_cancelled' then 'lecture_cancelled' else 'lecture_rescheduled' end;
      v_title:=coalesce(v_lecture.title,'Lecture schedule'); v_message:=case when v_type='lecture_cancelled' then 'A scheduled lecture has been cancelled.' else 'A lecture schedule has changed.' end;
      v_rendered := private.resolve_and_render_in_app_template(
        v_event.institute_id, v_event.event_type,
        jsonb_build_object(
          'institute_name', coalesce(v_inst_name, ''),
          'lecture_date', to_char(v_lecture.starts_at at time zone v_tz, 'YYYY-MM-DD'),
          'lecture_time', to_char(v_lecture.starts_at at time zone v_tz, 'HH24:MI')
        ),
        v_title, v_message, true
      );
      v_revision:=v_lecture.updated_at::text;

      if v_send_student then
        for v_student_id, v_prefs in select distinct e.student_id, s.notification_preferences from public.student_batch_assignments ba join public.student_enrollments e on e.institute_id=ba.institute_id and e.id=ba.enrollment_id and e.status in ('active','on_hold')
          join public.students s on s.institute_id=e.institute_id and s.id=e.student_id and s.status='active' and s.auth_id is not null
          where ba.institute_id=v_event.institute_id and ba.batch_id=v_lecture.batch_id and ba.start_date<=(v_lecture.starts_at at time zone v_tz)::date and (ba.end_date is null or ba.end_date>=(v_lecture.starts_at at time zone v_tz)::date)
        loop
          v_key:=v_type||':'||v_lecture.id::text||':'||v_revision||':'||v_student_id::text;
          if private.recipient_allows_in_app(v_prefs, 'academic') then
            insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data)
            values(v_event.institute_id,v_student_id,v_type,v_rendered->>'title',v_rendered->>'message',v_key,jsonb_build_object('resource_type','academic_lecture','resource_id',v_lecture.id,'action','view')) on conflict do nothing;
          end if;
        end loop;
      end if;

      if v_send_member then
        v_member_id := private.resolve_lecture_faculty_member(v_event.institute_id, v_lecture.professor_id, v_lecture.batch_id);
        if v_member_id is not null then
          select notification_preferences into v_prefs from public.institute_members where institute_id=v_event.institute_id and id=v_member_id;
          if private.recipient_allows_in_app(v_prefs, 'academic') then
            v_key:=v_type||':'||v_lecture.id::text||':'||v_revision||':member:'||v_member_id::text;
            insert into public.institute_notifications(institute_id,member_id,notification_type,title,message,event_key,action_data)
            values(v_event.institute_id,v_member_id,v_type,v_rendered->>'title',v_rendered->>'message',v_key,jsonb_build_object('resource_type','academic_lecture','resource_id',v_lecture.id,'action','view'))
            on conflict (institute_id,member_id,event_key) where member_id is not null do nothing;
          end if;
        end if;
      end if;
    end if;

  elsif v_event.event_type='academic.holiday_changed' then
    v_reason_code := v_event.payload ->> 'reason_code';

    if v_reason_code in ('HOLIDAY_DELETED', 'HOLIDAY_SCOPE_REMOVED') then
      v_branch_token := split_part(v_event.idempotency_key, ':', 3);
      v_old_branch_id := case when v_branch_token = 'all' or v_branch_token = '' then null else v_branch_token::uuid end;
      v_new_branch_id := case
        when v_reason_code = 'HOLIDAY_SCOPE_REMOVED'
          then nullif(split_part(v_event.idempotency_key, ':', 4), '')::uuid
        else null
      end;
      v_title := case when v_reason_code = 'HOLIDAY_DELETED' then 'Holiday cancelled' else 'Holiday schedule updated' end;
      v_message := case
        when v_reason_code = 'HOLIDAY_DELETED' then 'A scheduled holiday has been removed from your calendar.'
        else 'A holiday no longer applies to your branch schedule.'
      end;

      if v_send_student then
        for v_student_id, v_prefs in
          select distinct e.student_id, s.notification_preferences
          from public.student_enrollments e
          join public.students s on s.institute_id=e.institute_id and s.id=e.student_id and s.status='active' and s.auth_id is not null
          where e.institute_id=v_event.institute_id
            and e.status in ('active','on_hold')
            and (v_old_branch_id is null or e.branch_id = v_old_branch_id)
            and (v_new_branch_id is null or e.branch_id is distinct from v_new_branch_id)
        loop
          if private.recipient_allows_in_app(v_prefs, 'academic') then
            v_key := case when v_reason_code = 'HOLIDAY_DELETED' then 'holiday_deleted:' else 'holiday_scope_removed:' end
              || v_event.id::text || ':' || v_student_id::text;
            insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data)
            values(v_event.institute_id,v_student_id,'holiday_changed',v_title,v_message,v_key,jsonb_build_object('resource_type','academic_holiday','resource_id',v_event.aggregate_id,'action','view'))
            on conflict do nothing;
          end if;
        end loop;
      end if;

      if v_send_member then
        for v_member_id, v_prefs in
          select distinct m.id, m.notification_preferences
          from private.resolve_holiday_faculty_members(v_event.institute_id, v_old_branch_id) as fid
          join public.institute_members m on m.institute_id=v_event.institute_id and m.id=fid and m.status='active'
          where v_new_branch_id is null
            or not exists (
              select 1 from private.resolve_holiday_faculty_members(v_event.institute_id, v_new_branch_id) as nfid
              where nfid = fid
            )
        loop
          if private.recipient_allows_in_app(v_prefs, 'academic') then
            v_key := case when v_reason_code = 'HOLIDAY_DELETED' then 'holiday_deleted:' else 'holiday_scope_removed:' end
              || v_event.id::text || ':member:' || v_member_id::text;
            insert into public.institute_notifications(institute_id,member_id,notification_type,title,message,event_key,action_data)
            values(v_event.institute_id,v_member_id,'holiday_changed',v_title,v_message,v_key,jsonb_build_object('resource_type','academic_holiday','resource_id',v_event.aggregate_id,'action','view'))
            on conflict (institute_id,member_id,event_key) where member_id is not null do nothing;
          end if;
        end loop;
      end if;
    else
      select * into v_holiday from public.academic_holidays where institute_id=v_event.institute_id and id=v_event.aggregate_id;
      if found and mod(floor(extract(epoch from v_holiday.updated_at)*1000)::bigint,2147483647)=(v_event.payload->>'revision')::bigint then
        v_title := case when v_reason_code = 'HOLIDAY_DECLARED' then 'Holiday declared: ' || v_holiday.name else 'Holiday update: ' || v_holiday.name end;
        v_message := case
          when v_reason_code = 'HOLIDAY_DECLARED'
            then v_holiday.name || ' has been declared from ' || v_holiday.start_date::text || ' to ' || v_holiday.end_date::text || '.'
          else 'The holiday schedule has been updated for ' || v_holiday.name || ' (' || v_holiday.start_date::text || ' to ' || v_holiday.end_date::text || ').'
        end;
        v_rendered := private.resolve_and_render_in_app_template(
          v_event.institute_id, 'academic.holiday_changed',
          jsonb_build_object(
            'institute_name', coalesce(v_inst_name, ''),
            'holiday_name', v_holiday.name,
            'holiday_start_date', v_holiday.start_date::text,
            'holiday_end_date', v_holiday.end_date::text,
            'lecture_date', v_holiday.start_date::text
          ),
          v_title, v_message, true
        );

        if v_send_student then
          for v_student_id, v_prefs in select distinct e.student_id, s.notification_preferences from public.student_enrollments e join public.students s on s.institute_id=e.institute_id and s.id=e.student_id and s.status='active' and s.auth_id is not null
            where e.institute_id=v_event.institute_id and e.status in ('active','on_hold') and (v_holiday.branch_id is null or e.branch_id=v_holiday.branch_id)
          loop
            v_key:='holiday_changed:'||v_holiday.id::text||':'||v_holiday.updated_at::text||':'||v_student_id::text;
            if private.recipient_allows_in_app(v_prefs, 'academic') then
              insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data)
              values(v_event.institute_id,v_student_id,'holiday_changed',v_rendered->>'title',v_rendered->>'message',v_key,jsonb_build_object('resource_type','academic_holiday','resource_id',v_holiday.id,'action','view')) on conflict do nothing;
            end if;
          end loop;
        end if;

        if v_send_member then
          for v_member_id, v_prefs in
            select distinct m.id, m.notification_preferences
            from private.resolve_holiday_faculty_members(v_event.institute_id, v_holiday.branch_id) as fid
            join public.institute_members m on m.institute_id=v_event.institute_id and m.id=fid and m.status='active'
          loop
            if private.recipient_allows_in_app(v_prefs, 'academic') then
              v_key:='holiday_changed:'||v_holiday.id::text||':'||v_holiday.updated_at::text||':member:'||v_member_id::text;
              insert into public.institute_notifications(institute_id,member_id,notification_type,title,message,event_key,action_data)
              values(v_event.institute_id,v_member_id,'holiday_changed',v_rendered->>'title',v_rendered->>'message',v_key,jsonb_build_object('resource_type','academic_holiday','resource_id',v_holiday.id,'action','view'))
              on conflict (institute_id,member_id,event_key) where member_id is not null do nothing;
            end if;
          end loop;
        end if;
      end if;
    end if;

  elsif v_send_student then
    select * into v_exam from public.academic_exams where institute_id=v_event.institute_id and id=v_event.aggregate_id;
    if found and ((v_event.event_type='exam.scheduled' and v_exam.status='scheduled') or (v_event.event_type='exam.schedule_changed' and v_exam.status='scheduled' and mod(floor(extract(epoch from v_exam.scheduled_at)*1000)::bigint,2147483647)=(v_event.payload->>'revision')::bigint) or (v_event.event_type='exam.cancelled' and v_exam.status='cancelled') or (v_event.event_type in ('exam.results_published','exam.results_corrected') and v_exam.results_published_at is not null) or (v_event.event_type='exam.approaching' and v_exam.status='scheduled')) then
      select coalesce((select min(s.starts_at) from public.academic_exam_subjects s where s.institute_id=v_exam.institute_id and s.exam_id=v_exam.id), v_exam.scheduled_at) into v_exam_start;
      v_type:=case v_event.event_type when 'exam.scheduled' then 'exam_scheduled' when 'exam.schedule_changed' then 'exam_schedule_changed' when 'exam.cancelled' then 'exam_cancelled' when 'exam.results_published' then 'results_published' when 'exam.results_corrected' then 'results_corrected' else 'exam_reminder' end;
      v_title:=v_exam.name;
      v_message:=case v_type
        when 'results_published' then 'Official examination results are available.'
        when 'results_corrected' then 'A published examination result was corrected.'
        when 'exam_cancelled' then 'An examination has been cancelled.'
        when 'exam_schedule_changed' then 'An examination schedule has changed.'
        when 'exam_reminder' then
          case when v_exam_start is not null and v_tz is not null
            then 'Reminder: ' || v_exam.name || ' is scheduled for ' || to_char(v_exam_start at time zone v_tz, 'YYYY-MM-DD HH24:MI') || ' (' || v_tz || ').'
            else 'An examination is approaching.'
          end
        else 'An examination has been scheduled.'
      end;
      v_rendered := private.resolve_and_render_in_app_template(
        v_event.institute_id, v_event.event_type,
        jsonb_build_object(
          'institute_name', coalesce(v_inst_name, ''),
          'exam_name', v_exam.name,
          'exam_date', case when v_exam_start is not null and v_tz is not null
            then to_char(v_exam_start at time zone v_tz, 'YYYY-MM-DD HH24:MI') || ' (' || v_tz || ')' else '' end
        ),
        v_title, v_message, true
      );

      for v_student_id, v_prefs in select distinct e.student_id, s.notification_preferences from public.academic_student_exam_results r join public.academic_exam_subjects sub on sub.institute_id=r.institute_id and sub.id=r.exam_subject_id
        join public.student_enrollments e on e.institute_id=r.institute_id and e.id=r.enrollment_id
        join public.students s on s.institute_id=e.institute_id and s.id=e.student_id and s.status='active' and s.auth_id is not null
        where r.institute_id=v_event.institute_id and sub.exam_id=v_exam.id
          and (
            (v_event.event_type in ('exam.results_published','exam.results_corrected') and e.status <> 'cancelled')
            or (v_event.event_type not in ('exam.results_published','exam.results_corrected') and e.status in ('active','on_hold'))
          )
          and (v_event.event_type<>'exam.results_corrected' or r.id=(select er.result_id from public.academic_exam_result_events er where er.institute_id=v_event.institute_id and er.id=v_event.aggregate_id))
      loop
        if v_event.event_type='exam.scheduled' then v_key:='exam_published:'||v_exam.id::text||':'||v_student_id::text;
        elsif v_event.event_type='exam.results_published' then v_key:='exam_results_published:'||v_exam.id::text||':'||v_student_id::text;
        elsif v_event.event_type='exam.results_corrected' then v_key:='exam_results_corrected:'||v_event.aggregate_id::text||':'||v_student_id::text;
        elsif v_event.event_type='exam.schedule_changed' then v_key:='exam_schedule_changed:'||v_exam.id::text||':'||coalesce(v_exam.scheduled_at::text,'none')||':'||v_student_id::text;
        elsif v_event.event_type='exam.cancelled' then v_key:='exam_cancelled:'||v_exam.id::text||':'||coalesce(v_exam.scheduled_at::text,'none')||':'||v_student_id::text;
        else v_key:='exam_reminder:'||v_event.id::text||':'||v_student_id::text; end if;
        if private.recipient_allows_in_app(v_prefs, 'exam') then
          insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data)
          values(v_event.institute_id,v_student_id,v_type,v_rendered->>'title',v_rendered->>'message',v_key,jsonb_build_object('resource_type','academic_exam','resource_id',v_exam.id,'action','view')) on conflict do nothing;
          v_dispatched_count := v_dispatched_count + 1;
        end if;
      end loop;

      if v_occ_found then
        if v_dispatched_count > 0 then
          update public.communication_reminder_occurrences
          set status='dispatched',
              reason_code=case when v_has_external then 'DISPATCHED_IN_APP_ONLY' else 'DISPATCHED_IN_APP' end
          where id=v_occurrence.id;
        else
          update public.communication_reminder_occurrences
          set status='suppressed', reason_code='RECIPIENT_UNAVAILABLE'
          where id=v_occurrence.id;
        end if;
      end if;
    elsif v_occ_found then
      update public.communication_reminder_occurrences
      set status='suppressed', reason_code='EXAM_NOT_SCHEDULED'
      where id=v_occurrence.id;
    end if;
  end if;

  update public.shared_outbox_events set status='processed',locked_by=null,locked_until=null,processed_at=clock_timestamp(),last_error=null where id=p_event_id and status='processing' and locked_by=p_worker_id and fencing_token=p_fencing_token and locked_until>clock_timestamp();
  return found;
end;
$$;
revoke all on function public.service_handle_academic_communication_event(uuid,text,bigint) from public,anon,authenticated;
grant execute on function public.service_handle_academic_communication_event(uuid,text,bigint) to service_role;
