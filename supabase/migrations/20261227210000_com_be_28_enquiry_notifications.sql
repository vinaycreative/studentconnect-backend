-- COM-BE-28 — Enquiry Notifications & Staff Recipient Resolution
--
-- Fixes website and unassigned enquiry notification delivery using existing
-- permission and branch-access rules (no hardcoded role names), adds minimal
-- enquiry.assigned transactional outbox event/consumer, aligns canonical
-- enquiry action_data to resource_type = 'enquiry', and reuses COM-BE-27
-- effective in-app policy and preference helpers.

-- ----------------------------------------------------------------------------
-- 1. Extend default in-app policy registry with enquiry.assigned
-- ----------------------------------------------------------------------------

create or replace function private.default_in_app_event_policy(p_event_type text)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case
    when p_event_type in (
      'enquiry.created',
      'enquiry.assigned',
      'website.publication_changed',
      'communication.purchase_confirmed'
    ) then jsonb_build_object('enabled', true, 'recipients', jsonb_build_array('member'), 'channels', jsonb_build_array('in_app'))
    when p_event_type in (
      'student.admission_confirmed',
      'student.batch_assignment_changed',
      'fees.payment_confirmed',
      'fees.receipt_available',
      'fees.adjustment_applied',
      'fees.refund_processed',
      'attendance.absence_finalized',
      'attendance.corrected',
      'academic.lecture_rescheduled',
      'academic.lecture_cancelled',
      'academic.holiday_changed',
      'academic.material_published',
      'academic.assignment_published',
      'academic.assignment_deadline_changed',
      'academic.assignment_evaluated',
      'exam.scheduled',
      'exam.schedule_changed',
      'exam.cancelled',
      'exam.results_published',
      'exam.results_corrected'
    ) then jsonb_build_object('enabled', true, 'recipients', jsonb_build_array('student'), 'channels', jsonb_build_array('in_app'))
    else null
  end;
$$;

revoke all on function private.default_in_app_event_policy(text) from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2. Service-safe enquiry authorization helper matching RLS rules
--    (private.can_access_student_enquiry + private.has_institute_permission
--     + private.has_branch_access, evaluated against live membership state).
-- ----------------------------------------------------------------------------

create or replace function private.resolve_enquiry_member_authorized(
  p_institute_id uuid,
  p_member_id uuid,
  p_branch_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.institute_members m
    inner join public.institutes i
      on i.id = m.institute_id
    inner join public.institute_auth a
      on a.id = m.auth_id
    where m.institute_id = p_institute_id
      and m.id = p_member_id
      and m.status = 'active'
      and a.status = 'active'
      and i.status <> 'deactivated'
      and (
        m.id = i.owner_member_id
        or (
          exists (
            select 1
            from public.institute_member_roles mr
            inner join public.institute_roles r
              on r.institute_id = mr.institute_id
             and r.id = mr.role_id
             and r.status = 'active'
            inner join public.institute_role_permissions rp
              on rp.institute_id = r.institute_id
             and rp.role_id = r.id
            inner join public.institute_permissions p
              on p.id = rp.permission_id
            where mr.institute_id = m.institute_id
              and mr.member_id = m.id
              and p.key in ('student.enquiries.read', 'student.enquiries.manage')
          )
          and (
            p_branch_id is null
            or m.branch_access_type = 'all'
            or exists (
              select 1
              from public.institute_member_branches imb
              inner join public.institute_branches b
                on b.institute_id = imb.institute_id
               and b.id = imb.branch_id
               and b.status <> 'archived'
              where imb.institute_id = m.institute_id
                and imb.member_id = m.id
                and imb.branch_id = p_branch_id
            )
          )
        )
      )
  );
$$;

revoke all on function private.resolve_enquiry_member_authorized(uuid, uuid, uuid) from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 3. Transactional outbox producer: emit enquiry.assigned on meaningful
--    non-null assignment/reassignment updates (never on INSERT or removal).
-- ----------------------------------------------------------------------------

create or replace function private.emit_student_lifecycle_outbox_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event_type text;
  v_aggregate_type text;
  v_aggregate_id uuid;
  v_idempotency_key text;
  v_source text := 'api';
  v_payload jsonb;
  v_micros bigint;
  v_revision bigint;
begin
  if tg_table_name = 'student_enquiries' then
    if tg_op = 'INSERT' then
      v_event_type := 'enquiry.created';
      v_aggregate_type := 'student_enquiry';
      v_aggregate_id := new.id;
      v_idempotency_key := 'enquiry.created:' || new.id::text;
      if new.source = 'website' then v_source := 'website'; end if;
      v_payload := jsonb_build_object('source', v_source);
    elsif tg_op = 'UPDATE' then
      if new.assigned_member_id is null
         or new.assigned_member_id is not distinct from old.assigned_member_id then
        return new;
      end if;
      v_event_type := 'enquiry.assigned';
      v_aggregate_type := 'student_enquiry';
      v_aggregate_id := new.id;
      v_micros := floor(extract(epoch from clock_timestamp()) * 1000000)::bigint;
      v_revision := greatest(mod(v_micros, 2147483647), 1);
      v_idempotency_key := 'enquiry.assigned:' || new.id::text || ':' || new.assigned_member_id::text || ':' || v_micros::text;
      v_payload := jsonb_build_object('source', 'api', 'revision', v_revision);
    else
      return new;
    end if;
  elsif tg_table_name = 'student_enrollments' then
    if tg_op <> 'INSERT' then return new; end if;
    v_event_type := 'student.admission_confirmed';
    v_aggregate_type := 'student_enrollment';
    v_aggregate_id := new.id;
    v_idempotency_key := 'student.admission_confirmed:' || new.id::text;
    v_payload := jsonb_build_object('source', v_source);
  elsif tg_table_name = 'student_batch_assignments' then
    if tg_op <> 'INSERT' then return new; end if;
    v_event_type := 'student.batch_assignment_changed';
    v_aggregate_type := 'student_batch_assignment';
    v_aggregate_id := new.id;
    v_idempotency_key := 'student.batch_assignment_changed:' || new.id::text;
    v_payload := jsonb_build_object('source', v_source);
  else
    return new;
  end if;

  perform private.enqueue_shared_outbox_event(
    new.institute_id,
    v_event_type,
    v_aggregate_type,
    v_aggregate_id,
    1,
    v_payload,
    v_idempotency_key,
    transaction_timestamp()
  );
  return new;
end;
$$;

revoke all on function private.emit_student_lifecycle_outbox_event() from public, anon, authenticated;

drop trigger if exists trg_com_be28_enquiry_assigned_outbox on public.student_enquiries;
create trigger trg_com_be28_enquiry_assigned_outbox
  after update of assigned_member_id on public.student_enquiries
  for each row execute function private.emit_student_lifecycle_outbox_event();

-- ----------------------------------------------------------------------------
-- 4. Updated student lifecycle & enquiry notification consumer
--    - Canonical enquiry action_data: { resource_type: 'enquiry', resource_id, action: 'view' }
--    - Unassigned / website enquiries notify active owner + authorized staff
--    - Assigned enquiries notify active authorized assignee + active owner
--    - Inactive/unauthorized assignee falls back to unassigned staff rules
--    - Deduplicated per member; respects COM-BE-27 policy & personal preferences
--    - enquiry.assigned notifies only current matching active authorized assignee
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
  v_policy jsonb;
  v_enquiry public.student_enquiries%rowtype;
  v_owner_member_id uuid;
  v_assignee_authorized boolean := false;
  v_member_id uuid;
  v_student_id uuid;
  v_prefs jsonb;
  v_event_key text;
  v_display_name text;
  v_title text;
  v_message text;
begin
  select * into v_event
  from public.shared_outbox_events
  where id = p_event_id
  for update;

  if not found or v_event.status <> 'processing'
     or v_event.event_type not in ('enquiry.created','enquiry.assigned','student.admission_confirmed','student.batch_assignment_changed')
     or v_event.event_version <> 1
     or v_event.locked_by <> p_worker_id
     or v_event.fencing_token <> p_fencing_token
     or v_event.locked_until <= clock_timestamp() then
    return false;
  end if;

  v_policy := private.effective_event_policy(v_event.institute_id, v_event.event_type);

  if coalesce((v_policy ->> 'enabled')::boolean, false) then
    if coalesce(v_policy -> 'channels', '[]'::jsonb) - 'in_app' <> '[]'::jsonb then
      raise exception 'LIFECYCLE_EXTERNAL_DELIVERY_NOT_IMPLEMENTED' using errcode = '0A000';
    end if;

    if v_event.event_type = 'enquiry.created' then
      select e.* into v_enquiry
      from public.student_enquiries e
      where e.institute_id = v_event.institute_id
        and e.id = v_event.aggregate_id;

      if found then
        select i.owner_member_id into v_owner_member_id
        from public.institutes i
        inner join public.institute_members m
          on m.institute_id = i.id
         and m.id = i.owner_member_id
         and m.status = 'active'
        inner join public.institute_auth a
          on a.id = m.auth_id
         and a.status = 'active'
        where i.id = v_event.institute_id
          and i.status <> 'deactivated';

        if v_enquiry.assigned_member_id is not null then
          v_assignee_authorized := private.resolve_enquiry_member_authorized(
            v_event.institute_id,
            v_enquiry.assigned_member_id,
            v_enquiry.branch_id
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
          where m.institute_id = v_event.institute_id
            and m.status = 'active'
            and (
              (v_owner_member_id is not null and m.id = v_owner_member_id)
              or (v_assignee_authorized and m.id = v_enquiry.assigned_member_id)
              or (
                not v_assignee_authorized
                and private.resolve_enquiry_member_authorized(v_event.institute_id, m.id, v_enquiry.branch_id)
              )
            )
        loop
          if private.is_in_app_recipient_eligible(v_event.institute_id, v_event.event_type, 'enquiry', 'member', v_prefs) then
            insert into public.institute_notifications(
              institute_id, member_id, notification_type, title, message, event_key, action_data
            ) values (
              v_event.institute_id,
              v_member_id,
              'enquiry_created',
              v_title,
              v_message,
              v_event_key,
              jsonb_build_object('resource_type', 'enquiry', 'resource_id', v_enquiry.id, 'action', 'view')
            ) on conflict (institute_id, member_id, event_key) where member_id is not null do nothing;
          end if;
        end loop;
      end if;

    elsif v_event.event_type = 'enquiry.assigned' then
      select e.* into v_enquiry
      from public.student_enquiries e
      where e.institute_id = v_event.institute_id
        and e.id = v_event.aggregate_id;

      -- Only notify if the event still matches the current active, authorized assignee.
      if found
         and v_enquiry.assigned_member_id is not null
         and split_part(v_event.idempotency_key, ':', 3) = v_enquiry.assigned_member_id::text
         and private.resolve_enquiry_member_authorized(v_event.institute_id, v_enquiry.assigned_member_id, v_enquiry.branch_id) then
        select m.id, m.notification_preferences into v_member_id, v_prefs
        from public.institute_members m
        where m.institute_id = v_event.institute_id
          and m.id = v_enquiry.assigned_member_id
          and m.status = 'active';

        if v_member_id is not null
           and private.is_in_app_recipient_eligible(v_event.institute_id, v_event.event_type, 'enquiry', 'member', v_prefs) then
          v_display_name := left(coalesce(nullif(btrim(v_enquiry.student_name), ''), 'a prospective student'), 120);
          v_event_key := 'enquiry.assigned:' || v_enquiry.id::text || ':' || v_member_id::text || ':' || v_event.id::text;
          insert into public.institute_notifications(
            institute_id, member_id, notification_type, title, message, event_key, action_data
          ) values (
            v_event.institute_id,
            v_member_id,
            'enquiry_assigned',
            'Enquiry assigned',
            'An enquiry for ' || v_display_name || ' has been assigned to you.',
            v_event_key,
            jsonb_build_object('resource_type', 'enquiry', 'resource_id', v_enquiry.id, 'action', 'view')
          ) on conflict (institute_id, member_id, event_key) where member_id is not null do nothing;
        end if;
      end if;

    elsif v_event.event_type = 'student.admission_confirmed' then
      v_event_key := v_event.event_type || ':' || v_event.aggregate_id::text;
      select e.student_id, s.notification_preferences into v_student_id, v_prefs
      from public.student_enrollments e
      join public.students s on s.institute_id=e.institute_id and s.id=e.student_id and s.status='active' and s.auth_id is not null
      where e.institute_id=v_event.institute_id and e.id=v_event.aggregate_id;
      if v_student_id is not null
         and private.is_in_app_recipient_eligible(v_event.institute_id, v_event.event_type, 'student', 'student', v_prefs) then
        insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data)
        values (v_event.institute_id,v_student_id,'admission_confirmed','Admission confirmed','Your admission has been confirmed.',v_event_key,
          jsonb_build_object('resource_type','student_enrollment','resource_id',v_event.aggregate_id,'action','view'))
        on conflict (institute_id,student_id,event_key) where student_id is not null do nothing;
      end if;

    elsif v_event.event_type = 'student.batch_assignment_changed' then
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
-- 5. Idempotent baseline system template for enquiry.assigned (in_app)
-- ----------------------------------------------------------------------------

insert into public.communication_templates (
  ownership_model, institute_id, template_key, event_type, category, channel, language,
  name, subject, content, variable_schema, mandatory_variables,
  version_number, status, allow_customization, activated_at
) values (
  'system', null, 'enquiry.assigned', 'enquiry.assigned', 'enquiry', 'in_app', 'en',
  'Enquiry Assigned', 'Enquiry Assigned',
  '{"title":"Enquiry assigned","message":"An enquiry for {{enquiry_name}} has been assigned to you."}'::jsonb,
  '["enquiry_name"]'::jsonb, '["enquiry_name"]'::jsonb, 1, 'active', true, now()
) on conflict do nothing;
