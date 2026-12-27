-- COM-BE-31 — Enquiry Follow-up & Assignment Deadline Reminders
--
-- - Extends private.default_reminder_policy() with:
--     enquiry_follow_up:   at_due = true (member, in_app)
--     assignment_deadline: hours_before = [24] (student, in_app)
-- - Adds candidate discovery, revalidation, occurrence recording, and
--   transactional outbox dispatch for both reminder types using existing
--   communication_reminder_occurrences, shared_outbox_events, and handlers.
-- - Uses LEFT JOIN communication_settings and excludes non-'deferred'
--   existing occurrences to avoid unconfigured-institute gaps and head-of-line
--   starvation.
-- - Uses a bounded 24h catch-up window on enquiry follow-ups to prevent
--   historical floods when enabled by default.
-- - Preserves all COM-BE-27/28/29/30 behavior, quiet-hours exemption for
--   in-app reminders, and external channel safety gates.

-- ----------------------------------------------------------------------------
-- 1. Extend default reminder policy helper
-- ----------------------------------------------------------------------------

create or replace function private.default_reminder_policy(p_category text)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case
    when p_category = 'enquiry_follow_up' then
      jsonb_build_object(
        'enabled', true,
        'recipients', jsonb_build_array('member'),
        'channels', jsonb_build_array('in_app'),
        'at_due', true
      )
    when p_category = 'fee_upcoming' then
      jsonb_build_object(
        'enabled', true,
        'recipients', jsonb_build_array('student'),
        'channels', jsonb_build_array('in_app'),
        'days_before', jsonb_build_array(3, 0)
      )
    when p_category = 'fee_overdue' then
      jsonb_build_object(
        'enabled', true,
        'recipients', jsonb_build_array('student'),
        'channels', jsonb_build_array('in_app'),
        'days_after', jsonb_build_array(3, 6, 9, 12, 15)
      )
    when p_category = 'assignment_deadline' then
      jsonb_build_object(
        'enabled', true,
        'recipients', jsonb_build_array('student'),
        'channels', jsonb_build_array('in_app'),
        'hours_before', jsonb_build_array(24)
      )
    when p_category = 'exam_schedule' then
      jsonb_build_object(
        'enabled', true,
        'recipients', jsonb_build_array('student'),
        'channels', jsonb_build_array('in_app'),
        'hours_before', 24
      )
    else null
  end;
$$;

revoke all on function private.default_reminder_policy(text) from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2. Enquiry follow-up recipient resolution helper
--    Prefers valid active/authorized follow-up member_id; falls back to
--    COM-BE-28 enquiry assignment / owner / branch-authorized staff rules.
-- ----------------------------------------------------------------------------

create or replace function private.resolve_enquiry_followup_recipients(
  p_institute_id uuid,
  p_followup_member_id uuid,
  p_branch_id uuid,
  p_assigned_member_id uuid
)
returns setof uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_owner_member_id uuid;
  v_assignee_authorized boolean := false;
begin
  if p_followup_member_id is not null
     and private.resolve_enquiry_member_authorized(p_institute_id, p_followup_member_id, p_branch_id) then
    return next p_followup_member_id;
    return;
  end if;

  select i.owner_member_id into v_owner_member_id
  from public.institutes i
  inner join public.institute_members m
    on m.institute_id = i.id and m.id = i.owner_member_id and m.status = 'active'
  inner join public.institute_auth a
    on a.id = m.auth_id and a.status = 'active'
  where i.id = p_institute_id and i.status <> 'deactivated';

  if p_assigned_member_id is not null then
    v_assignee_authorized := private.resolve_enquiry_member_authorized(
      p_institute_id, p_assigned_member_id, p_branch_id
    );
  end if;

  return query
  select distinct m.id
  from public.institute_members m
  where m.institute_id = p_institute_id
    and m.status = 'active'
    and (
      (v_owner_member_id is not null and m.id = v_owner_member_id)
      or (v_assignee_authorized and m.id = p_assigned_member_id)
      or (
        not v_assignee_authorized
        and private.resolve_enquiry_member_authorized(p_institute_id, m.id, p_branch_id)
      )
    );
end;
$$;

revoke all on function private.resolve_enquiry_followup_recipients(uuid, uuid, uuid, uuid) from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 3. Enquiry follow-up reminder candidate discovery, revalidation, and record
-- ----------------------------------------------------------------------------

create or replace function public.service_list_enquiry_followup_reminder_candidates(
  p_batch_size integer default 100
) returns table(
  institute_id uuid,
  followup_id uuid,
  followup_at timestamptz,
  deadline_revision text
)
language sql
security definer
set search_path = ''
as $$
  select
    f.institute_id,
    f.id,
    f.followup_at,
    rev.deadline_revision
  from public.student_enquiry_followups f
  inner join public.student_enquiries e
    on e.institute_id = f.institute_id
   and e.id = f.enquiry_id
   and e.status not in ('converted', 'lost')
  inner join public.institutes i
    on i.id = f.institute_id
   and i.status = 'active'
  left join public.communication_settings cs
    on cs.institute_id = f.institute_id
  cross join lateral (
    select
      private.effective_reminder_policy(f.institute_id, 'enquiry_follow_up') as rule,
      greatest(mod(floor(extract(epoch from f.followup_at) * 1000)::bigint, 2147483647), 1)::text as deadline_revision
  ) rev
  where f.status = 'pending'
    and f.followup_at is not null
    and f.followup_at <= clock_timestamp()
    -- Bounded 24h catch-up prevents flooding months-old historical follow-ups.
    and f.followup_at >= clock_timestamp() - interval '24 hours'
    and coalesce((cs.channels ->> 'in_app')::boolean, true) is true
    and coalesce((cs.categories ->> 'enquiry')::boolean, true) is true
    and coalesce((rev.rule ->> 'enabled')::boolean, false) is true
    and coalesce((rev.rule ->> 'at_due')::boolean, false) is true
    and not exists (
      select 1 from public.communication_reminder_occurrences o
      where o.institute_id = f.institute_id
        and o.reminder_category = 'enquiry_follow_up'
        and o.resource_type = 'student_enquiry_followup'
        and o.resource_id = f.id
        and o.deadline_revision = rev.deadline_revision
        and o.interval_key = 'at_due'
        and o.status <> 'deferred'
    )
    and exists (
      select 1 from private.resolve_enquiry_followup_recipients(
        f.institute_id, f.member_id, e.branch_id, e.assigned_member_id
      )
    )
  order by f.followup_at, f.institute_id, f.id
  limit least(greatest(coalesce(p_batch_size, 100), 1), 200);
$$;

revoke all on function public.service_list_enquiry_followup_reminder_candidates(integer) from public, anon, authenticated;
grant execute on function public.service_list_enquiry_followup_reminder_candidates(integer) to service_role;

create or replace function public.service_revalidate_enquiry_followup_reminder(
  p_institute_id uuid,
  p_followup_id uuid,
  p_deadline_revision text,
  p_interval_key text,
  p_scheduled_for timestamptz
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_f public.student_enquiry_followups%rowtype;
  v_e public.student_enquiries%rowtype;
  v_inst_status text;
  v_channels jsonb;
  v_categories jsonb;
  v_policy jsonb;
  v_rev text;
begin
  select * into v_f
  from public.student_enquiry_followups
  where institute_id = p_institute_id and id = p_followup_id;
  if not found then
    return jsonb_build_object('relevant', false, 'reason_code', 'FOLLOWUP_NOT_FOUND');
  end if;
  if v_f.status = 'completed' then
    return jsonb_build_object('relevant', false, 'reason_code', 'FOLLOWUP_COMPLETED');
  end if;
  if v_f.status = 'cancelled' then
    return jsonb_build_object('relevant', false, 'reason_code', 'FOLLOWUP_CANCELLED');
  end if;
  if v_f.status <> 'pending' or v_f.followup_at is null then
    return jsonb_build_object('relevant', false, 'reason_code', 'FOLLOWUP_INELIGIBLE');
  end if;

  v_rev := greatest(mod(floor(extract(epoch from v_f.followup_at) * 1000)::bigint, 2147483647), 1)::text;
  if v_rev <> p_deadline_revision then
    return jsonb_build_object('relevant', false, 'reason_code', 'FOLLOWUP_RESCHEDULED');
  end if;
  if p_interval_key <> 'at_due' or v_f.followup_at > clock_timestamp() then
    return jsonb_build_object('relevant', false, 'reason_code', 'REMINDER_NOT_DUE');
  end if;

  select * into v_e
  from public.student_enquiries
  where institute_id = p_institute_id and id = v_f.enquiry_id;
  if not found then
    return jsonb_build_object('relevant', false, 'reason_code', 'ENQUIRY_NOT_FOUND');
  end if;
  if v_e.status = 'converted' then
    return jsonb_build_object('relevant', false, 'reason_code', 'ENQUIRY_CONVERTED');
  end if;
  if v_e.status = 'lost' then
    return jsonb_build_object('relevant', false, 'reason_code', 'ENQUIRY_LOST');
  end if;

  select status into v_inst_status from public.institutes where id = p_institute_id;
  if v_inst_status is null or v_inst_status <> 'active' then
    return jsonb_build_object('relevant', false, 'reason_code', 'INSTITUTE_UNAVAILABLE');
  end if;

  select channels, categories into v_channels, v_categories
  from public.communication_settings where institute_id = p_institute_id;
  if found then
    if coalesce((v_channels ->> 'in_app')::boolean, true) is not true
       or coalesce((v_categories ->> 'enquiry')::boolean, true) is not true then
      return jsonb_build_object('relevant', false, 'reason_code', 'CHANNEL_OR_CATEGORY_DISABLED');
    end if;
  end if;

  v_policy := private.effective_reminder_policy(p_institute_id, 'enquiry_follow_up');
  if coalesce((v_policy ->> 'enabled')::boolean, false) is not true
     or coalesce((v_policy ->> 'at_due')::boolean, false) is not true then
    return jsonb_build_object('relevant', false, 'reason_code', 'REMINDER_DISABLED');
  end if;

  if not exists (
    select 1 from private.resolve_enquiry_followup_recipients(
      p_institute_id, v_f.member_id, v_e.branch_id, v_e.assigned_member_id
    )
  ) then
    return jsonb_build_object('relevant', false, 'reason_code', 'RECIPIENT_UNAVAILABLE');
  end if;

  return jsonb_build_object('relevant', true, 'reason_code', null);
end;
$$;

revoke all on function public.service_revalidate_enquiry_followup_reminder(uuid, uuid, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.service_revalidate_enquiry_followup_reminder(uuid, uuid, text, text, timestamptz) to service_role;

create or replace function public.service_record_enquiry_followup_reminder_occurrence(
  p_institute_id uuid,
  p_followup_id uuid,
  p_deadline_revision text,
  p_interval_key text,
  p_occurrence_key text,
  p_scheduled_for timestamptz
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_check jsonb;
  v_id uuid;
begin
  v_check := public.service_revalidate_enquiry_followup_reminder(
    p_institute_id, p_followup_id, p_deadline_revision, p_interval_key, p_scheduled_for
  );
  if not coalesce((v_check ->> 'relevant')::boolean, false) then
    return false;
  end if;

  insert into public.communication_reminder_occurrences(
    institute_id, reminder_category, resource_type, resource_id,
    deadline_revision, interval_key, occurrence_key, scheduled_for, status, reason_code
  )
  values (
    p_institute_id, 'enquiry_follow_up', 'student_enquiry_followup', p_followup_id,
    p_deadline_revision, p_interval_key, p_occurrence_key, p_scheduled_for, 'queued', 'READY_FOR_DISPATCH'
  )
  on conflict (institute_id, occurrence_key) do nothing
  returning id into v_id;

  if v_id is null then
    return false;
  end if;

  perform private.enqueue_shared_outbox_event(
    p_institute_id,
    'enquiry.follow_up_due',
    'student_enquiry_followup',
    p_followup_id,
    1,
    jsonb_build_object('source', 'system', 'revision', p_deadline_revision::bigint),
    'followup_reminder:' || p_occurrence_key,
    p_scheduled_for
  );
  return true;
end;
$$;

revoke all on function public.service_record_enquiry_followup_reminder_occurrence(uuid, uuid, text, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.service_record_enquiry_followup_reminder_occurrence(uuid, uuid, text, text, text, timestamptz) to service_role;

-- ----------------------------------------------------------------------------
-- 4. Extend student lifecycle notification consumer with enquiry.follow_up_due
--    (preserves COM-BE-28 enquiry rules and COM-BE-29 admission consolidation)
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
  v_dispatched_count integer := 0;
  v_policy jsonb;
  v_has_in_app boolean := false;
  v_has_external boolean := false;
  v_enquiry public.student_enquiries%rowtype;
  v_owner_member_id uuid;
  v_assignee_authorized boolean := false;
  v_member_id uuid;
  v_student_id uuid;
  v_batch_name text;
  v_prefs jsonb;
  v_event_key text;
  v_display_name text;
  v_title text;
  v_message text;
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
          select timezone into v_tz from public.institutes where id = v_event.institute_id;

          v_display_name := left(coalesce(nullif(btrim(v_enquiry.student_name), ''), 'a prospective student'), 120);
          v_title := 'Enquiry follow-up due';
          v_message := case
            when v_followup.followup_at is not null and v_tz is not null
              then 'Your scheduled follow-up with ' || v_display_name || ' (' || to_char(v_followup.followup_at at time zone v_tz, 'YYYY-MM-DD HH24:MI') || ' ' || v_tz || ') is due.'
            else 'Your scheduled follow-up with ' || v_display_name || ' is due.'
          end;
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
        if v_enquiry.source = 'website' then
          v_title := 'New website enquiry';
          v_message := 'A new enquiry has been received from ' || v_display_name || ' through your institute website.';
        else
          v_title := 'New enquiry';
          v_message := 'A new enquiry has been created for ' || v_display_name || '.';
        end if;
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
          v_event_key := 'enquiry.assigned:' || v_enquiry.id::text || ':' || v_member_id::text || ':' || v_event.id::text;
          insert into public.institute_notifications(
            institute_id, member_id, notification_type, title, message, event_key, action_data
          ) values (
            v_event.institute_id, v_member_id, 'enquiry_assigned', 'Enquiry assigned',
            'An enquiry for ' || v_display_name || ' has been assigned to you.', v_event_key,
            jsonb_build_object('resource_type', 'enquiry', 'resource_id', v_enquiry.id, 'action', 'view')
          ) on conflict (institute_id, member_id, event_key) where member_id is not null do nothing;
        end if;
      end if;

    elsif v_has_in_app and v_event.event_type = 'student.admission_confirmed' then
      v_event_key := v_event.event_type || ':' || v_event.aggregate_id::text;
      select e.student_id, s.notification_preferences into v_student_id, v_prefs
      from public.student_enrollments e
      join public.students s on s.institute_id=e.institute_id and s.id=e.student_id and s.status='active' and s.auth_id is not null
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

        insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data)
        values (v_event.institute_id,v_student_id,'admission_confirmed','Admission confirmed',v_message,v_event_key,
          jsonb_build_object('resource_type','student_enrollment','resource_id',v_event.aggregate_id,'action','view'))
        on conflict (institute_id,student_id,event_key) where student_id is not null do nothing;
      end if;

    elsif v_has_in_app and v_event.event_type = 'student.batch_assignment_changed' then
      v_event_key := v_event.event_type || ':' || v_event.aggregate_id::text;
      select e.student_id, s.notification_preferences into v_student_id, v_prefs
      from public.student_batch_assignments a
      join public.student_enrollments e on e.institute_id=a.institute_id and e.id=a.enrollment_id
      join public.students s on s.institute_id=e.institute_id and s.id=e.student_id and s.status='active' and s.auth_id is not null
      where a.institute_id=v_event.institute_id and a.id=v_event.aggregate_id;
      if v_student_id is not null
         and private.is_in_app_recipient_eligible(v_event.institute_id, v_event.event_type, 'student', 'student', v_prefs) then
        insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data)
        values (v_event.institute_id,v_student_id,'batch_assignment_changed','Batch updated','Your batch assignment has changed.',v_event_key,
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
-- 5. Assignment deadline reminder candidate discovery, revalidation, record
-- ----------------------------------------------------------------------------

create or replace function public.service_list_assignment_reminder_candidates(
  p_batch_size integer default 100
) returns table(
  institute_id uuid,
  assignment_id uuid,
  due_at timestamptz,
  deadline_revision text
)
language sql
security definer
set search_path = ''
as $$
  select
    a.institute_id,
    a.id,
    a.due_at,
    rev.deadline_revision
  from public.academic_assignments a
  inner join public.institutes i
    on i.id = a.institute_id
   and i.status = 'active'
  left join public.communication_settings cs
    on cs.institute_id = a.institute_id
  cross join lateral (
    select
      private.effective_reminder_policy(a.institute_id, 'assignment_deadline') as rule,
      greatest(mod(floor(extract(epoch from a.due_at) * 1000)::bigint, 2147483647), 1)::text as deadline_revision
  ) rev
  where a.status = 'published'
    and a.due_at is not null
    and a.due_at > clock_timestamp()
    and coalesce((cs.channels ->> 'in_app')::boolean, true) is true
    and coalesce((cs.categories ->> 'academic')::boolean, true) is true
    and coalesce((rev.rule ->> 'enabled')::boolean, false) is true
    and exists (
      select 1
      from jsonb_array_elements_text(coalesce(rev.rule -> 'hours_before', '[]'::jsonb)) h
      where a.due_at - (h::integer || ' hours')::interval <= clock_timestamp()
        and not exists (
          select 1 from public.communication_reminder_occurrences o
          where o.institute_id = a.institute_id
            and o.reminder_category = 'assignment_deadline'
            and o.resource_type = 'academic_assignment'
            and o.resource_id = a.id
            and o.deadline_revision = rev.deadline_revision
            and o.interval_key = 'before_' || h::integer::text || 'h'
            and o.status <> 'deferred'
        )
    )
    and exists (
      select 1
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
               and ba.start_date <= (clock_timestamp() at time zone i.timezone)::date
               and (ba.end_date is null or ba.end_date >= (clock_timestamp() at time zone i.timezone)::date)
           )
         )
       )
      join public.students s
        on s.institute_id = e.institute_id
       and s.id = e.student_id
       and s.status = 'active'
      where t.institute_id = a.institute_id
        and t.assignment_id = a.id
        -- 'submitted' and 'evaluated' are complete; 'returned' permits resubmission.
        and not exists (
          select 1 from public.academic_student_assignment_submissions sub
          where sub.institute_id = a.institute_id
            and sub.assignment_id = a.id
            and sub.enrollment_id = e.id
            and sub.status in ('submitted', 'evaluated')
        )
    )
  order by a.due_at, a.institute_id, a.id
  limit least(greatest(coalesce(p_batch_size, 100), 1), 200);
$$;

revoke all on function public.service_list_assignment_reminder_candidates(integer) from public, anon, authenticated;
grant execute on function public.service_list_assignment_reminder_candidates(integer) to service_role;

create or replace function public.service_revalidate_assignment_reminder(
  p_institute_id uuid,
  p_assignment_id uuid,
  p_deadline_revision text,
  p_interval_key text,
  p_scheduled_for timestamptz
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_a public.academic_assignments%rowtype;
  v_inst_status text;
  v_channels jsonb;
  v_categories jsonb;
  v_policy jsonb;
  v_rev text;
  v_hours integer;
begin
  select * into v_a
  from public.academic_assignments
  where institute_id = p_institute_id and id = p_assignment_id;
  if not found then
    return jsonb_build_object('relevant', false, 'reason_code', 'ASSIGNMENT_NOT_FOUND');
  end if;
  if v_a.status <> 'published' then
    return jsonb_build_object('relevant', false, 'reason_code', 'ASSIGNMENT_NOT_PUBLISHED');
  end if;
  if v_a.due_at is null then
    return jsonb_build_object('relevant', false, 'reason_code', 'ASSIGNMENT_NO_DEADLINE');
  end if;
  if v_a.due_at <= clock_timestamp() then
    return jsonb_build_object('relevant', false, 'reason_code', 'ASSIGNMENT_PAST_DUE');
  end if;

  v_rev := greatest(mod(floor(extract(epoch from v_a.due_at) * 1000)::bigint, 2147483647), 1)::text;
  if v_rev <> p_deadline_revision then
    return jsonb_build_object('relevant', false, 'reason_code', 'ASSIGNMENT_DEADLINE_CHANGED');
  end if;

  select status into v_inst_status from public.institutes where id = p_institute_id;
  if v_inst_status is null or v_inst_status <> 'active' then
    return jsonb_build_object('relevant', false, 'reason_code', 'INSTITUTE_UNAVAILABLE');
  end if;

  select channels, categories into v_channels, v_categories
  from public.communication_settings where institute_id = p_institute_id;
  if found then
    if coalesce((v_channels ->> 'in_app')::boolean, true) is not true
       or coalesce((v_categories ->> 'academic')::boolean, true) is not true then
      return jsonb_build_object('relevant', false, 'reason_code', 'CHANNEL_OR_CATEGORY_DISABLED');
    end if;
  end if;

  v_policy := private.effective_reminder_policy(p_institute_id, 'assignment_deadline');
  if coalesce((v_policy ->> 'enabled')::boolean, false) is not true then
    return jsonb_build_object('relevant', false, 'reason_code', 'REMINDER_DISABLED');
  end if;

  if p_interval_key !~ '^before_[1-9][0-9]*h$' then
    return jsonb_build_object('relevant', false, 'reason_code', 'INVALID_REMINDER_INTERVAL');
  end if;
  v_hours := substring(p_interval_key from '^before_([0-9]+)h$')::integer;
  if not exists (
    select 1 from jsonb_array_elements_text(coalesce(v_policy -> 'hours_before', '[]'::jsonb)) h
    where h::integer = v_hours
  ) then
    return jsonb_build_object('relevant', false, 'reason_code', 'REMINDER_OFFSET_DISABLED');
  end if;
  if p_scheduled_for <> v_a.due_at - (v_hours || ' hours')::interval or p_scheduled_for > clock_timestamp() then
    return jsonb_build_object('relevant', false, 'reason_code', 'REMINDER_NOT_DUE');
  end if;

  return jsonb_build_object('relevant', true, 'reason_code', null);
end;
$$;

revoke all on function public.service_revalidate_assignment_reminder(uuid, uuid, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.service_revalidate_assignment_reminder(uuid, uuid, text, text, timestamptz) to service_role;

create or replace function public.service_record_assignment_reminder_occurrence(
  p_institute_id uuid,
  p_assignment_id uuid,
  p_deadline_revision text,
  p_interval_key text,
  p_occurrence_key text,
  p_scheduled_for timestamptz
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_check jsonb;
  v_id uuid;
begin
  v_check := public.service_revalidate_assignment_reminder(
    p_institute_id, p_assignment_id, p_deadline_revision, p_interval_key, p_scheduled_for
  );
  if not coalesce((v_check ->> 'relevant')::boolean, false) then
    return false;
  end if;

  insert into public.communication_reminder_occurrences(
    institute_id, reminder_category, resource_type, resource_id,
    deadline_revision, interval_key, occurrence_key, scheduled_for, status, reason_code
  )
  values (
    p_institute_id, 'assignment_deadline', 'academic_assignment', p_assignment_id,
    p_deadline_revision, p_interval_key, p_occurrence_key, p_scheduled_for, 'queued', 'READY_FOR_DISPATCH'
  )
  on conflict (institute_id, occurrence_key) do nothing
  returning id into v_id;

  if v_id is null then
    return false;
  end if;

  perform private.enqueue_shared_outbox_event(
    p_institute_id,
    'academic.assignment_approaching',
    'academic_assignment',
    p_assignment_id,
    1,
    jsonb_build_object('source', 'system', 'revision', p_deadline_revision::bigint),
    'assignment_reminder:' || p_occurrence_key,
    p_scheduled_for
  );
  return true;
end;
$$;

revoke all on function public.service_record_assignment_reminder_occurrence(uuid, uuid, text, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.service_record_assignment_reminder_occurrence(uuid, uuid, text, text, text, timestamptz) to service_role;

-- ----------------------------------------------------------------------------
-- 6. Extend academic/exam handler with academic.assignment_approaching
--    (preserves all COM-BE-29 and COM-BE-30 behavior verbatim)
-- ----------------------------------------------------------------------------

create or replace function public.service_handle_academic_communication_event(p_event_id uuid,p_worker_id text,p_fencing_token bigint)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  v_event public.shared_outbox_events%rowtype; v_policy jsonb; v_student_id uuid; v_member_id uuid; v_record_id uuid; v_session_id uuid;
  v_lecture public.academic_lectures%rowtype; v_exam public.academic_exams%rowtype; v_holiday public.academic_holidays%rowtype;
  v_assignment public.academic_assignments%rowtype; v_subject_name text;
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
  v_type text; v_title text; v_message text; v_key text; v_action_type text; v_action_id uuid; v_revision text; v_category text;
begin
  select * into v_event from public.shared_outbox_events where id=p_event_id for update;
  if not found or v_event.status<>'processing' or v_event.event_version<>1 or v_event.locked_by<>p_worker_id
    or v_event.fencing_token<>p_fencing_token or v_event.locked_until<=clock_timestamp()
    or v_event.event_type not in ('attendance.absence_finalized','attendance.corrected','academic.lecture_rescheduled','academic.lecture_cancelled','academic.holiday_changed','academic.material_published','academic.assignment_published','academic.assignment_approaching','academic.assignment_deadline_changed','academic.assignment_evaluated','exam.scheduled','exam.schedule_changed','exam.cancelled','exam.results_published','exam.results_corrected','exam.approaching') then return false; end if;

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

  v_category:=case when v_event.event_type like 'attendance.%' then 'attendance' when v_event.event_type like 'exam.%' then 'exam' else 'academic' end;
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

  if v_event.event_type = 'academic.assignment_approaching' and v_send_student then
    select * into v_assignment from public.academic_assignments where institute_id=v_event.institute_id and id=v_event.aggregate_id;
    select timezone into v_tz from public.institutes where id=v_event.institute_id;
    if found and v_assignment.status = 'published' and v_assignment.due_at is not null then
      if v_assignment.subject_id is not null then
        select s.name into v_subject_name from public.academic_subjects s where s.institute_id=v_assignment.institute_id and s.id=v_assignment.subject_id;
      end if;
      v_title := case when v_occ_found and v_occurrence.interval_key = 'before_24h' then 'Assignment due tomorrow' else 'Assignment deadline reminder' end;
      v_message := v_assignment.title
        || case when v_subject_name is not null and btrim(v_subject_name) <> '' then ' (' || btrim(v_subject_name) || ')' else '' end
        || ' is due on ' || to_char(v_assignment.due_at at time zone v_tz, 'YYYY-MM-DD HH24:MI') || ' (' || v_tz || '). Submit your assignment before the deadline.';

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
          values(v_event.institute_id,v_student_id,'assignment_deadline_reminder',v_title,v_message,v_key,jsonb_build_object('resource_type','academic_assignment','resource_id',v_assignment.id,'action','view'))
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
      v_action_type:='academic_attendance'; v_action_id:=v_session_id;
      insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data)
      values(v_event.institute_id,v_student_id,v_type,v_title,v_message,v_key,jsonb_build_object('resource_type',v_action_type,'resource_id',v_action_id,'action','view')) on conflict do nothing;
    end if;

  elsif v_event.event_type='academic.material_published' and v_send_student then
    if exists(select 1 from public.academic_materials m where m.institute_id=v_event.institute_id and m.id=v_event.aggregate_id and m.status='published' and mod(floor(extract(epoch from m.updated_at)*1000)::bigint,2147483647)=(v_event.payload->>'revision')::bigint) then
      for v_student_id, v_prefs in select distinct e.student_id, s.notification_preferences from public.academic_material_targets t join public.student_enrollments e on e.institute_id=t.institute_id and e.status in ('active','on_hold') and ((t.course_id is not null and e.course_id=t.course_id) or (t.batch_id is not null and exists(select 1 from public.student_batch_assignments ba where ba.institute_id=e.institute_id and ba.enrollment_id=e.id and ba.batch_id=t.batch_id and ba.start_date<=(clock_timestamp() at time zone (select timezone from public.institutes where id=v_event.institute_id))::date and (ba.end_date is null or ba.end_date>=(clock_timestamp() at time zone (select timezone from public.institutes where id=v_event.institute_id))::date)))) join public.students s on s.institute_id=e.institute_id and s.id=e.student_id and s.status='active' and s.auth_id is not null where t.institute_id=v_event.institute_id and t.material_id=v_event.aggregate_id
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
      for v_student_id, v_prefs in select distinct e.student_id, s.notification_preferences from public.academic_assignment_targets t join public.student_enrollments e on e.institute_id=t.institute_id and e.status in ('active','on_hold') and ((t.enrollment_id is not null and t.enrollment_id=e.id) or (t.batch_id is not null and exists(select 1 from public.student_batch_assignments ba where ba.institute_id=e.institute_id and ba.enrollment_id=e.id and ba.batch_id=t.batch_id and ba.start_date<=(clock_timestamp() at time zone (select timezone from public.institutes where id=v_event.institute_id))::date and (ba.end_date is null or ba.end_date>=(clock_timestamp() at time zone (select timezone from public.institutes where id=v_event.institute_id))::date)))) join public.students s on s.institute_id=e.institute_id and s.id=e.student_id and s.status='active' and s.auth_id is not null where t.institute_id=v_event.institute_id and t.assignment_id=v_event.aggregate_id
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
      v_revision:=v_lecture.updated_at::text;

      if v_send_student then
        for v_student_id, v_prefs in select distinct e.student_id, s.notification_preferences from public.student_batch_assignments ba join public.student_enrollments e on e.institute_id=ba.institute_id and e.id=ba.enrollment_id and e.status in ('active','on_hold')
          join public.students s on s.institute_id=e.institute_id and s.id=e.student_id and s.status='active' and s.auth_id is not null
          where ba.institute_id=v_event.institute_id and ba.batch_id=v_lecture.batch_id and ba.start_date<=(v_lecture.starts_at at time zone (select timezone from public.institutes where id=v_event.institute_id))::date and (ba.end_date is null or ba.end_date>=(v_lecture.starts_at at time zone (select timezone from public.institutes where id=v_event.institute_id))::date)
        loop
          v_key:=v_type||':'||v_lecture.id::text||':'||v_revision||':'||v_student_id::text;
          if private.recipient_allows_in_app(v_prefs, 'academic') then
            insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data)
            values(v_event.institute_id,v_student_id,v_type,v_title,v_message,v_key,jsonb_build_object('resource_type','academic_lecture','resource_id',v_lecture.id,'action','view')) on conflict do nothing;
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
            values(v_event.institute_id,v_member_id,v_type,v_title,v_message,v_key,jsonb_build_object('resource_type','academic_lecture','resource_id',v_lecture.id,'action','view'))
            on conflict (institute_id,member_id,event_key) where member_id is not null do nothing;
          end if;
        end if;
      end if;
    end if;

  elsif v_event.event_type='academic.holiday_changed' then
    select * into v_holiday from public.academic_holidays where institute_id=v_event.institute_id and id=v_event.aggregate_id;
    if found and mod(floor(extract(epoch from v_holiday.updated_at)*1000)::bigint,2147483647)=(v_event.payload->>'revision')::bigint then
      if v_send_student then
        for v_student_id, v_prefs in select distinct e.student_id, s.notification_preferences from public.student_enrollments e join public.students s on s.institute_id=e.institute_id and s.id=e.student_id and s.status='active' and s.auth_id is not null
          where e.institute_id=v_event.institute_id and e.status in ('active','on_hold') and (v_holiday.branch_id is null or e.branch_id=v_holiday.branch_id)
        loop
          v_key:='holiday_changed:'||v_holiday.id::text||':'||v_holiday.updated_at::text||':'||v_student_id::text;
          if private.recipient_allows_in_app(v_prefs, 'academic') then
            insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data)
            values(v_event.institute_id,v_student_id,'holiday_changed','Holiday update: '||v_holiday.name,'The holiday schedule has been updated for '||v_holiday.name||'.',v_key,jsonb_build_object('resource_type','academic_holiday','resource_id',v_holiday.id,'action','view')) on conflict do nothing;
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
            values(v_event.institute_id,v_member_id,'holiday_changed','Holiday update: '||v_holiday.name,'The holiday schedule has been updated for '||v_holiday.name||'.',v_key,jsonb_build_object('resource_type','academic_holiday','resource_id',v_holiday.id,'action','view'))
            on conflict (institute_id,member_id,event_key) where member_id is not null do nothing;
          end if;
        end loop;
      end if;
    end if;

  elsif v_send_student then
    select * into v_exam from public.academic_exams where institute_id=v_event.institute_id and id=v_event.aggregate_id;
    select timezone into v_tz from public.institutes where id=v_event.institute_id;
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
          values(v_event.institute_id,v_student_id,v_type,v_title,v_message,v_key,jsonb_build_object('resource_type','academic_exam','resource_id',v_exam.id,'action','view')) on conflict do nothing;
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

-- ----------------------------------------------------------------------------
-- 7. Idempotent baseline system templates (in_app)
-- ----------------------------------------------------------------------------

insert into public.communication_templates (
  ownership_model, institute_id, template_key, event_type, category, channel, language,
  name, subject, content, variable_schema, mandatory_variables,
  version_number, status, allow_customization, activated_at
) values
(
  'system', null, 'enquiry.follow_up_due', 'enquiry.follow_up_due', 'enquiry', 'in_app', 'en',
  'Enquiry Follow-up Reminder', 'Enquiry Follow-up Due',
  '{"title":"Enquiry follow-up due","message":"Your scheduled follow-up with {{student_name}} ({{followup_at}}) is due."}'::jsonb,
  '["student_name","followup_at"]'::jsonb, '["student_name"]'::jsonb, 1, 'active', true, now()
),
(
  'system', null, 'academic.assignment_approaching', 'academic.assignment_approaching', 'academic', 'in_app', 'en',
  'Assignment Deadline Reminder', 'Assignment Deadline Reminder',
  '{"title":"Assignment deadline reminder","message":"{{assignment_title}} is due on {{due_at}}. Submit your assignment before the deadline."}'::jsonb,
  '["assignment_title","due_at"]'::jsonb, '["assignment_title","due_at"]'::jsonb, 1, 'active', true, now()
)
on conflict do nothing;
