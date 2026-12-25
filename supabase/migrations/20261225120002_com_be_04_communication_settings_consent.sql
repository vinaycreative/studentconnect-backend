-- COM-BE-04. New administrator roles already receive the permission catalogue.
insert into public.institute_permissions(key,module,description) values
 ('communication.settings.manage','communication','Manage institute communication policies'),
 ('communication.consent.manage','communication','Record student and guardian communication consent')
on conflict (key) do nothing;
insert into public.institute_role_permissions(institute_id,role_id,permission_id)
select r.institute_id,r.id,p.id from public.institute_roles r cross join public.institute_permissions p
where r.system_key='administrator' and p.key in ('communication.settings.manage','communication.consent.manage')
on conflict do nothing;

create table public.communication_settings (
  institute_id uuid primary key references public.institutes(id) on delete restrict,
  version integer not null check (version > 0),
  channels jsonb not null check (jsonb_typeof(channels)='object' and
    channels ?& array['in_app','email','sms','whatsapp'] and
    channels - array['in_app','email','sms','whatsapp']='{}'::jsonb and
    not jsonb_path_exists(channels,'$.* ? (@.type() != "boolean")')),
  categories jsonb not null check (jsonb_typeof(categories)='object'),
  events jsonb not null check (jsonb_typeof(events)='object'),
  reminders jsonb not null check (jsonb_typeof(reminders)='object'),
  guardians jsonb not null check (jsonb_typeof(guardians)='object'),
  quiet_hours jsonb not null check (jsonb_typeof(quiet_hours)='object' and
    quiet_hours ?& array['enabled','start','end'] and jsonb_typeof(quiet_hours->'enabled')='boolean'
    and (quiet_hours->>'start') ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    and (quiet_hours->>'end') ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    and (quiet_hours->>'start') <> (quiet_hours->>'end')),
  -- Provider selection is unavailable until the provider table and tenant checks exist.
  email_provider_config_id uuid check (email_provider_config_id is null),
  sms_provider_config_id uuid check (sms_provider_config_id is null),
  whatsapp_provider_config_id uuid check (whatsapp_provider_config_id is null),
  updated_by_member_id uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (institute_id,updated_by_member_id) references public.institute_members(institute_id,id)
);
create trigger trg_communication_settings_updated_at before update on public.communication_settings
for each row execute function private.set_updated_at();
alter table public.communication_settings enable row level security;
revoke all on public.communication_settings from public,anon,authenticated,service_role;
grant select,insert,update on public.communication_settings to service_role;
grant select on public.communication_settings to authenticated;
create policy communication_settings_read on public.communication_settings for select to authenticated
using (private.has_institute_permission(institute_id,'communication.settings.manage'));

-- Reserve only the versioned namespace. Legacy profile RPCs may replace the rest of the JSON.
create function private.protect_communication_preferences() returns trigger
language plpgsql set search_path='' as $$
begin
  if coalesce(auth.role(),'') <> 'service_role' then
    new.notification_preferences := new.notification_preferences - 'communication_v1';
    if tg_op='UPDATE' and old.notification_preferences ? 'communication_v1' then
      new.notification_preferences := new.notification_preferences ||
        jsonb_build_object('communication_v1',old.notification_preferences->'communication_v1');
    end if;
  end if;
  return new;
end $$;
revoke all on function private.protect_communication_preferences() from public,anon,authenticated;
create trigger trg_student_communication_preferences before insert or update of notification_preferences on public.students
for each row execute function private.protect_communication_preferences();
create trigger trg_member_communication_preferences before insert or update of notification_preferences on public.institute_members
for each row execute function private.protect_communication_preferences();

create table public.communication_consent_events (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null references public.institutes(id) on delete restrict,
  subject_type text not null check (subject_type in ('student','guardian','member')),
  student_id uuid,
  member_id uuid,
  guardian_slot integer check (guardian_slot >= 0),
  guardian_key text check (guardian_key ~ '^[0-9a-f]{64}$'),
  destination_hash text not null check (destination_hash ~ '^[0-9a-f]{64}$'),
  channel text not null check (channel in ('email','sms','whatsapp')),
  category text not null check (category in ('announcement','enquiry','student','fees','attendance','academic','exam','website','communication')),
  action text not null check (action in ('consent','opt_out','revoke')),
  source text not null check (source in ('staff','member_self')),
  evidence_document_id uuid,
  actor_member_id uuid not null,
  effective_at timestamptz not null default clock_timestamp(),
  created_at timestamptz not null default clock_timestamp(),
  foreign key (institute_id,student_id) references public.students(institute_id,id),
  foreign key (institute_id,member_id) references public.institute_members(institute_id,id),
  foreign key (institute_id,actor_member_id) references public.institute_members(institute_id,id),
  foreign key (institute_id,evidence_document_id) references public.student_documents(institute_id,id),
  check ((subject_type='member' and member_id is not null and member_id=actor_member_id and student_id is null and source='member_self')
      or (subject_type<>'member' and student_id is not null and member_id is null and source='staff')),
  check ((subject_type='guardian')=(guardian_key is not null) and (subject_type='guardian')=(guardian_slot is not null)),
  check ((source='staff' and action='consent')=(evidence_document_id is not null))
);
create index idx_consent_student_destination on public.communication_consent_events
 (institute_id,student_id,subject_type,channel,category,destination_hash,effective_at desc,id desc)
 where student_id is not null;
create index idx_consent_member_destination on public.communication_consent_events
 (institute_id,member_id,channel,category,destination_hash,effective_at desc,id desc)
 where member_id is not null;
alter table public.communication_consent_events enable row level security;
revoke all on public.communication_consent_events from public,anon,authenticated,service_role;
grant select on public.communication_consent_events to service_role;

-- Scope consent to an authorized enrollment for branch-limited staff.
create function public.can_manage_communication_consent(p_institute_id uuid,p_student_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select private.has_institute_permission(p_institute_id,'communication.consent.manage')
    and exists (
      select 1 from public.institute_members m join public.students s on s.institute_id=m.institute_id
      where m.institute_id=p_institute_id and m.id=private.current_institute_member_id(p_institute_id)
        and s.id=p_student_id and (private.is_institute_owner(p_institute_id) or m.branch_access_type='all'
          or exists(select 1 from public.student_enrollments e where e.institute_id=p_institute_id
            and e.student_id=p_student_id and e.status in ('active','on_hold')
            and private.has_branch_access(p_institute_id,e.branch_id))))
$$;
revoke all on function public.can_manage_communication_consent(uuid,uuid) from public,anon;
grant execute on function public.can_manage_communication_consent(uuid,uuid) to authenticated;

-- Only the backend resolves and hashes authoritative contacts. Serialize decisions on
-- the subject and reject a changed profile between resolution and persistence.
create function public.service_record_communication_consent(
  p_institute_id uuid,p_actor_member_id uuid,p_subject_type text,p_subject_id uuid,
  p_expected_updated_at timestamptz,p_destination_hash text,p_channel text,p_category text,
  p_action text,p_guardian_key text default null,p_guardian_slot integer default null,
  p_evidence_document_id uuid default null
) returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid; v_updated_at timestamptz;
begin
  if not exists(select 1 from public.institute_members where institute_id=p_institute_id
      and id=p_actor_member_id and status='active') then
    raise exception 'FORBIDDEN' using errcode='42501';
  end if;
  if p_subject_type='member' then
    select updated_at into v_updated_at from public.institute_members
      where institute_id=p_institute_id and id=p_subject_id and id=p_actor_member_id and status='active' for update;
  else
    select updated_at into v_updated_at from public.students
      where institute_id=p_institute_id and id=p_subject_id
        and (p_subject_type<>'guardian' or (p_guardian_slot>=0 and p_guardian_slot<jsonb_array_length(guardian_details))) for update;
  end if;
  if v_updated_at is null or v_updated_at is distinct from p_expected_updated_at then
    raise exception 'CONTACT_CHANGED' using errcode='40001';
  end if;
  if p_action='consent' and p_subject_type<>'member' then
    perform 1 from public.student_documents d join public.shared_files f
      on f.institute_id=d.institute_id and f.id=d.file_id
      where d.institute_id=p_institute_id and d.student_id=p_subject_id and d.id=p_evidence_document_id
      and d.document_type='communication_consent' and d.verification_status='verified'
      and f.visibility='private' and f.status='available' and f.deleted_at is null for share of d,f;
    if not found then raise exception 'INVALID_EVIDENCE' using errcode='23514'; end if;
  end if;
  insert into public.communication_consent_events(institute_id,actor_member_id,subject_type,student_id,member_id,
    guardian_slot,guardian_key,destination_hash,channel,category,action,source,evidence_document_id)
  values (p_institute_id,p_actor_member_id,p_subject_type,
    case when p_subject_type<>'member' then p_subject_id end,case when p_subject_type='member' then p_subject_id end,
    p_guardian_slot,p_guardian_key,p_destination_hash,p_channel,p_category,p_action,
    case when p_subject_type='member' then 'member_self' else 'staff' end,p_evidence_document_id)
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.service_record_communication_consent(uuid,uuid,text,uuid,timestamptz,text,text,text,text,text,integer,uuid) from public,anon,authenticated;
grant execute on function public.service_record_communication_consent(uuid,uuid,text,uuid,timestamptz,text,text,text,text,text,integer,uuid) to service_role;
