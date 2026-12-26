-- COM-BE-05 — Announcements, Audience Targeting, Publication Snapshots & In-App Integration.
-- Reuses institutes, branches, courses, batches, students, enrollments, batch assignments,
-- institute_members, shared_files, institute_notifications, shared_outbox_events and RBAC.

insert into public.institute_permissions (key, module, description) values
  ('communication.announcements.read', 'communication', 'View announcements, drafts, publication snapshots and audience previews'),
  ('communication.announcements.manage', 'communication', 'Create, edit, schedule, correct, delete drafts and archive announcements'),
  ('communication.announcements.publish', 'communication', 'Publish and withdraw institute announcements')
on conflict (key) do nothing;

insert into public.institute_role_permissions (institute_id, role_id, permission_id)
select r.institute_id, r.id, p.id
from public.institute_roles r
cross join public.institute_permissions p
where r.system_key = 'administrator'
  and p.key in (
    'communication.announcements.read',
    'communication.announcements.manage',
    'communication.announcements.publish'
  )
on conflict do nothing;

-- ============================================================================
-- 1. institute_announcements
-- ============================================================================
create table public.institute_announcements (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null references public.institutes(id) on delete restrict,
  title text not null,
  content text not null,
  attachments jsonb not null default '[]'::jsonb,
  priority text not null default 'normal',
  channels jsonb not null default '["in_app"]'::jsonb,
  recipient_categories jsonb not null default '["student","member"]'::jsonb,
  status text not null default 'draft',
  revision integer not null default 1,
  publication_revision integer,
  scheduled_at timestamptz,
  published_at timestamptz,
  expires_at timestamptz,
  withdrawn_at timestamptz,
  withdrawn_by uuid,
  withdrawal_reason text,
  archived_at timestamptz,
  archived_by uuid,
  corrected_from_announcement_id uuid,
  published_by uuid,
  created_by uuid not null,
  updated_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint uq_institute_announcements_tenant_id unique (institute_id, id),
  constraint fk_institute_announcements_created_by
    foreign key (institute_id, created_by) references public.institute_members(institute_id, id) on delete restrict,
  constraint fk_institute_announcements_updated_by
    foreign key (institute_id, updated_by) references public.institute_members(institute_id, id) on delete restrict,
  constraint fk_institute_announcements_published_by
    foreign key (institute_id, published_by) references public.institute_members(institute_id, id) on delete restrict,
  constraint fk_institute_announcements_withdrawn_by
    foreign key (institute_id, withdrawn_by) references public.institute_members(institute_id, id) on delete restrict,
  constraint fk_institute_announcements_archived_by
    foreign key (institute_id, archived_by) references public.institute_members(institute_id, id) on delete restrict,
  constraint fk_institute_announcements_corrected_from
    foreign key (institute_id, corrected_from_announcement_id) references public.institute_announcements(institute_id, id) on delete restrict,

  constraint chk_institute_announcements_title check (length(btrim(title)) between 1 and 200),
  constraint chk_institute_announcements_content check (length(btrim(content)) between 1 and 10000),
  constraint chk_institute_announcements_attachments check (jsonb_typeof(attachments) = 'array' and jsonb_array_length(attachments) <= 10),
  constraint chk_institute_announcements_priority check (priority in ('normal', 'important')),
  constraint chk_institute_announcements_channels check (
    jsonb_typeof(channels) = 'array'
    and jsonb_array_length(channels) between 1 and 4
    and not jsonb_path_exists(channels, '$[*] ? (@.type() != "string" || !(@ == "in_app" || @ == "email" || @ == "sms" || @ == "whatsapp"))')
  ),
  constraint chk_institute_announcements_categories check (
    jsonb_typeof(recipient_categories) = 'array'
    and jsonb_array_length(recipient_categories) between 1 and 3
    and not jsonb_path_exists(recipient_categories, '$[*] ? (@.type() != "string" || !(@ == "student" || @ == "member" || @ == "guardian"))')
  ),
  constraint chk_institute_announcements_status check (status in ('draft', 'scheduled', 'published', 'withdrawn', 'archived')),
  constraint chk_institute_announcements_revision check (revision > 0),
  constraint chk_institute_announcements_pub_revision check (publication_revision is null or publication_revision > 0),
  constraint chk_institute_announcements_self_correction check (
    corrected_from_announcement_id is null or corrected_from_announcement_id <> id
  ),
  constraint chk_institute_announcements_withdrawal_reason check (
    withdrawal_reason is null or length(btrim(withdrawal_reason)) between 1 and 500
  ),
  constraint chk_institute_announcements_scheduled_state check (
    status <> 'scheduled' or scheduled_at is not null
  ),
  constraint chk_institute_announcements_published_state check (
    status not in ('published', 'withdrawn')
    or (published_at is not null and published_by is not null and publication_revision is not null)
  ),
  constraint chk_institute_announcements_withdrawn_state check (
    status <> 'withdrawn' or (withdrawn_at is not null and withdrawn_by is not null)
  ),
  constraint chk_institute_announcements_archived_state check (
    status <> 'archived' or (archived_at is not null and archived_by is not null)
  ),
  constraint chk_institute_announcements_expiry check (
    expires_at is null or expires_at > coalesce(published_at, scheduled_at, created_at)
  )
);

create index idx_institute_announcements_status_created
  on public.institute_announcements (institute_id, status, created_at desc, id desc);
create index idx_institute_announcements_published
  on public.institute_announcements (institute_id, published_at desc, id desc)
  where published_at is not null;
create index idx_institute_announcements_created_by
  on public.institute_announcements (institute_id, created_by);
create index idx_institute_announcements_corrected_from
  on public.institute_announcements (institute_id, corrected_from_announcement_id)
  where corrected_from_announcement_id is not null;
create index idx_institute_announcements_scheduled_due
  on public.institute_announcements (status, scheduled_at)
  where status = 'scheduled';

create trigger trg_institute_announcements_updated_at
  before update on public.institute_announcements
  for each row execute function private.set_updated_at();

create or replace function private.protect_published_announcement()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if old.status <> 'draft' or old.published_at is not null then
      raise exception 'ANNOUNCEMENT_DELETE_FORBIDDEN' using errcode = '23514';
    end if;
    return old;
  end if;

  -- Published content and metadata are permanently immutable once published.
  if old.published_at is not null then
    if new.institute_id is distinct from old.institute_id
       or new.title is distinct from old.title
       or new.content is distinct from old.content
       or new.attachments is distinct from old.attachments
       or new.priority is distinct from old.priority
       or new.channels is distinct from old.channels
       or new.recipient_categories is distinct from old.recipient_categories
       or new.published_at is distinct from old.published_at
       or new.published_by is distinct from old.published_by
       or new.publication_revision is distinct from old.publication_revision
       or new.corrected_from_announcement_id is distinct from old.corrected_from_announcement_id
       or new.created_by is distinct from old.created_by
       or new.scheduled_at is distinct from old.scheduled_at
       or new.expires_at is distinct from old.expires_at then
      raise exception 'PUBLISHED_ANNOUNCEMENT_IMMUTABLE' using errcode = '23514';
    end if;
  end if;

  -- Enforce forward-only lifecycle transitions.
  if new.status is distinct from old.status then
    if old.status = 'archived' then
      raise exception 'INVALID_LIFECYCLE_TRANSITION' using errcode = '23514';
    elsif old.status = 'withdrawn' and new.status <> 'archived' then
      raise exception 'INVALID_LIFECYCLE_TRANSITION' using errcode = '23514';
    elsif old.status = 'published' and new.status not in ('withdrawn', 'archived') then
      raise exception 'INVALID_LIFECYCLE_TRANSITION' using errcode = '23514';
    elsif old.status = 'scheduled' and new.status not in ('draft', 'published', 'archived') then
      raise exception 'INVALID_LIFECYCLE_TRANSITION' using errcode = '23514';
    elsif old.status = 'draft' and new.status not in ('scheduled', 'published', 'archived') then
      raise exception 'INVALID_LIFECYCLE_TRANSITION' using errcode = '23514';
    end if;
  end if;

  return new;
end;
$$;
revoke all on function private.protect_published_announcement() from public, anon, authenticated;

create trigger trg_protect_published_announcement
  before update or delete on public.institute_announcements
  for each row execute function private.protect_published_announcement();

-- ============================================================================
-- 2. institute_announcement_targets
-- ============================================================================
create table public.institute_announcement_targets (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null references public.institutes(id) on delete restrict,
  announcement_id uuid not null,
  audience_type text not null,
  branch_id uuid,
  course_id uuid,
  batch_id uuid,
  student_id uuid,
  member_id uuid,
  created_at timestamptz not null default now(),

  constraint uq_institute_announcement_targets_tenant_id unique (institute_id, id),
  constraint fk_announcement_targets_announcement
    foreign key (institute_id, announcement_id) references public.institute_announcements(institute_id, id) on delete cascade,
  constraint fk_announcement_targets_branch
    foreign key (institute_id, branch_id) references public.institute_branches(institute_id, id) on delete restrict,
  constraint fk_announcement_targets_course
    foreign key (institute_id, course_id) references public.academic_courses(institute_id, id) on delete restrict,
  constraint fk_announcement_targets_batch
    foreign key (institute_id, batch_id) references public.academic_batches(institute_id, id) on delete restrict,
  constraint fk_announcement_targets_student
    foreign key (institute_id, student_id) references public.students(institute_id, id) on delete restrict,
  constraint fk_announcement_targets_member
    foreign key (institute_id, member_id) references public.institute_members(institute_id, id) on delete restrict,

  constraint chk_announcement_targets_type check (
    audience_type in (
      'all_students', 'all_staff', 'all_members',
      'branch_students', 'branch_staff',
      'course', 'batch', 'student', 'member'
    )
  ),
  constraint chk_announcement_targets_exact_ref check (
    (audience_type in ('all_students', 'all_staff', 'all_members')
      and num_nonnulls(branch_id, course_id, batch_id, student_id, member_id) = 0)
    or (audience_type in ('branch_students', 'branch_staff')
      and branch_id is not null and num_nonnulls(course_id, batch_id, student_id, member_id) = 0)
    or (audience_type = 'course'
      and course_id is not null and num_nonnulls(branch_id, batch_id, student_id, member_id) = 0)
    or (audience_type = 'batch'
      and batch_id is not null and num_nonnulls(branch_id, course_id, student_id, member_id) = 0)
    or (audience_type = 'student'
      and student_id is not null and num_nonnulls(branch_id, course_id, batch_id, member_id) = 0)
    or (audience_type = 'member'
      and member_id is not null and num_nonnulls(branch_id, course_id, batch_id, student_id) = 0)
  ),
  constraint uq_announcement_targets_dedup unique nulls not distinct (
    institute_id, announcement_id, audience_type,
    branch_id, course_id, batch_id, student_id, member_id
  )
);

create index idx_announcement_targets_announcement
  on public.institute_announcement_targets (institute_id, announcement_id);
create index idx_announcement_targets_branch
  on public.institute_announcement_targets (institute_id, branch_id) where branch_id is not null;
create index idx_announcement_targets_course
  on public.institute_announcement_targets (institute_id, course_id) where course_id is not null;
create index idx_announcement_targets_batch
  on public.institute_announcement_targets (institute_id, batch_id) where batch_id is not null;
create index idx_announcement_targets_student
  on public.institute_announcement_targets (institute_id, student_id) where student_id is not null;
create index idx_announcement_targets_member
  on public.institute_announcement_targets (institute_id, member_id) where member_id is not null;

create or replace function private.protect_published_announcement_targets()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_ann_id uuid := case when tg_op = 'DELETE' then old.announcement_id else new.announcement_id end;
  v_inst_id uuid := case when tg_op = 'DELETE' then old.institute_id else new.institute_id end;
  v_status text;
  v_published_at timestamptz;
begin
  select status, published_at into v_status, v_published_at
  from public.institute_announcements
  where institute_id = v_inst_id and id = v_ann_id;

  if v_published_at is not null or v_status in ('published', 'withdrawn', 'archived') then
    raise exception 'PUBLISHED_ANNOUNCEMENT_TARGETS_IMMUTABLE' using errcode = '23514';
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;
revoke all on function private.protect_published_announcement_targets() from public, anon, authenticated;

create trigger trg_protect_published_announcement_targets
  before insert or update or delete on public.institute_announcement_targets
  for each row execute function private.protect_published_announcement_targets();

-- ============================================================================
-- 3. communication_requests (minimal shared parent for announcement publication)
-- ============================================================================
create table public.communication_requests (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null references public.institutes(id) on delete restrict,
  announcement_id uuid,
  request_type text not null,
  status text not null default 'published',
  title text not null,
  content text not null,
  channels jsonb not null,
  attachments jsonb not null default '[]'::jsonb,
  idempotency_key text not null,
  recipient_count integer not null default 0,
  student_count integer not null default 0,
  member_count integer not null default 0,
  guardian_count integer not null default 0,
  eligible_in_app_count integer not null default 0,
  suppressed_count integer not null default 0,
  created_by_member_id uuid,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint uq_communication_requests_tenant_id unique (institute_id, id),
  constraint uq_communication_requests_idempotency unique (institute_id, idempotency_key),
  constraint fk_communication_requests_announcement
    foreign key (institute_id, announcement_id) references public.institute_announcements(institute_id, id) on delete restrict,
  constraint fk_communication_requests_actor
    foreign key (institute_id, created_by_member_id) references public.institute_members(institute_id, id) on delete restrict,
  constraint chk_communication_requests_type check (request_type in ('announcement', 'individual', 'bulk', 'automated', 'reminder')),
  constraint chk_communication_requests_status check (status in ('draft', 'scheduled', 'published', 'processing', 'completed', 'cancelled')),
  constraint chk_communication_requests_channels check (jsonb_typeof(channels) = 'array' and jsonb_array_length(channels) >= 1),
  constraint chk_communication_requests_attachments check (jsonb_typeof(attachments) = 'array'),
  constraint chk_communication_requests_counts check (
    recipient_count >= 0 and student_count >= 0 and member_count >= 0
    and guardian_count >= 0 and eligible_in_app_count >= 0 and suppressed_count >= 0
  ),
  constraint chk_communication_requests_idempotency_key check (
    idempotency_key ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$'
  )
);

create unique index uq_communication_requests_announcement
  on public.communication_requests (institute_id, announcement_id)
  where announcement_id is not null;
create index idx_communication_requests_institute_status
  on public.communication_requests (institute_id, status, created_at desc);

create trigger trg_communication_requests_updated_at
  before update on public.communication_requests
  for each row execute function private.set_updated_at();

-- ============================================================================
-- 4. communication_request_recipients (publication-time immutable snapshot)
-- ============================================================================
create table public.communication_request_recipients (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null references public.institutes(id) on delete restrict,
  request_id uuid not null,
  recipient_type text not null,
  student_id uuid,
  member_id uuid,
  guardian_slot integer,
  destination_hash text,
  in_app_eligible boolean not null default false,
  eligibility_status text not null,
  eligibility_reason text not null,
  channel_summary jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),

  constraint uq_comm_request_recipients_tenant_id unique (institute_id, id),
  constraint fk_comm_request_recipients_request
    foreign key (institute_id, request_id) references public.communication_requests(institute_id, id) on delete restrict,
  constraint fk_comm_request_recipients_student
    foreign key (institute_id, student_id) references public.students(institute_id, id) on delete restrict,
  constraint fk_comm_request_recipients_member
    foreign key (institute_id, member_id) references public.institute_members(institute_id, id) on delete restrict,
  constraint chk_comm_request_recipients_type check (recipient_type in ('student', 'member', 'guardian')),
  constraint chk_comm_request_recipients_identity check (
    (recipient_type = 'student' and student_id is not null and member_id is null and guardian_slot is null)
    or (recipient_type = 'member' and member_id is not null and student_id is null and guardian_slot is null)
    or (recipient_type = 'guardian' and student_id is not null and member_id is null and guardian_slot is not null and guardian_slot >= 0 and destination_hash is not null)
  ),
  constraint chk_comm_request_recipients_hash check (destination_hash is null or destination_hash ~ '^[0-9a-f]{64}$'),
  constraint chk_comm_request_recipients_status check (eligibility_status in ('eligible', 'deferred', 'suppressed', 'invalid')),
  constraint chk_comm_request_recipients_reason check (eligibility_reason ~ '^[A-Z][A-Z0-9_]{0,79}$'),
  constraint chk_comm_request_recipients_summary check (jsonb_typeof(channel_summary) = 'object')
);

create unique index uq_comm_request_recipients_student
  on public.communication_request_recipients (request_id, student_id)
  where recipient_type = 'student';
create unique index uq_comm_request_recipients_member
  on public.communication_request_recipients (request_id, member_id)
  where recipient_type = 'member';
create unique index uq_comm_request_recipients_guardian_slot
  on public.communication_request_recipients (request_id, student_id, guardian_slot)
  where recipient_type = 'guardian';
create unique index uq_comm_request_recipients_guardian_dest
  on public.communication_request_recipients (request_id, student_id, destination_hash)
  where recipient_type = 'guardian';
create index idx_comm_request_recipients_request
  on public.communication_request_recipients (institute_id, request_id, recipient_type);
create index idx_comm_request_recipients_student
  on public.communication_request_recipients (institute_id, student_id, request_id)
  where student_id is not null;
create index idx_comm_request_recipients_member
  on public.communication_request_recipients (institute_id, member_id, request_id)
  where member_id is not null;

-- ============================================================================
-- 5. Extend institute_notifications with nullable tenant-safe announcement_id
-- ============================================================================
alter table public.institute_notifications
  add column if not exists announcement_id uuid;

alter table public.institute_notifications
  add constraint fk_institute_notification_announcement
    foreign key (institute_id, announcement_id) references public.institute_announcements(institute_id, id) on delete restrict;

create index idx_notification_announcement
  on public.institute_notifications (institute_id, announcement_id)
  where announcement_id is not null;

-- ============================================================================
-- 6. RLS & privileges (service_role manages writes; authenticated gets read-only where permitted)
-- ============================================================================
alter table public.institute_announcements enable row level security;
alter table public.institute_announcement_targets enable row level security;
alter table public.communication_requests enable row level security;
alter table public.communication_request_recipients enable row level security;

revoke all on public.institute_announcements from public, anon, authenticated, service_role;
revoke all on public.institute_announcement_targets from public, anon, authenticated, service_role;
revoke all on public.communication_requests from public, anon, authenticated, service_role;
revoke all on public.communication_request_recipients from public, anon, authenticated, service_role;

grant select, insert, update, delete on public.institute_announcements to service_role;
grant select, insert, update, delete on public.institute_announcement_targets to service_role;
grant select, insert on public.communication_requests to service_role;
grant select, insert on public.communication_request_recipients to service_role;

grant select on public.institute_announcements to authenticated;
grant select on public.institute_announcement_targets to authenticated;
grant select on public.communication_requests to authenticated;

create policy announcements_staff_read on public.institute_announcements
  for select to authenticated
  using (private.has_institute_permission(institute_id, 'communication.announcements.read'));

create policy announcement_targets_staff_read on public.institute_announcement_targets
  for select to authenticated
  using (private.has_institute_permission(institute_id, 'communication.announcements.read'));

create policy communication_requests_staff_read on public.communication_requests
  for select to authenticated
  using (private.has_institute_permission(institute_id, 'communication.announcements.read'));

-- Snapshot rows contain recipient identifiers; restrict access strictly to service_role
-- (and internal backend authorization) rather than exposing directly to clients.

-- ============================================================================
-- 7. Atomic publication RPC (service_role only)
-- ============================================================================
create or replace function public.service_publish_announcement(
  p_institute_id uuid,
  p_announcement_id uuid,
  p_actor_member_id uuid,
  p_recipients jsonb,
  p_counts jsonb,
  p_source text default 'api',
  p_idempotency_key text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_ann public.institute_announcements%rowtype;
  v_req public.communication_requests%rowtype;
  v_target_count integer;
  v_pub_rev integer;
  v_now timestamptz := clock_timestamp();
  v_idem text;
  v_event_id uuid;
  v_inserted_count integer := 0;
begin
  if p_source not in ('api', 'system') then
    raise exception 'INVALID_SOURCE' using errcode = '22023';
  end if;
  if jsonb_typeof(p_recipients) <> 'array' then
    raise exception 'INVALID_RECIPIENTS' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.institute_members
    where institute_id = p_institute_id and id = p_actor_member_id and status = 'active'
  ) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select * into v_ann
  from public.institute_announcements
  where institute_id = p_institute_id and id = p_announcement_id
  for update;

  if not found then
    raise exception 'ANNOUNCEMENT_NOT_FOUND' using errcode = 'P0002';
  end if;

  -- Idempotent repeat publish returns the existing publication snapshot without duplicates.
  if v_ann.status = 'published' then
    select * into v_req
    from public.communication_requests
    where institute_id = p_institute_id and announcement_id = p_announcement_id;
    return jsonb_build_object(
      'already_published', true,
      'announcement_id', v_ann.id,
      'status', v_ann.status,
      'publication_revision', v_ann.publication_revision,
      'published_at', v_ann.published_at,
      'request_id', v_req.id,
      'recipient_count', v_req.recipient_count
    );
  end if;

  if v_ann.status not in ('draft', 'scheduled') then
    raise exception 'INVALID_LIFECYCLE_STATE' using errcode = '23514';
  end if;

  if v_ann.expires_at is not null and v_ann.expires_at <= v_now then
    raise exception 'ANNOUNCEMENT_EXPIRED' using errcode = '23514';
  end if;

  select count(*) into v_target_count
  from public.institute_announcement_targets
  where institute_id = p_institute_id and announcement_id = p_announcement_id;

  if v_target_count = 0 then
    raise exception 'TARGETS_REQUIRED' using errcode = '23514';
  end if;

  if jsonb_array_length(p_recipients) = 0 then
    raise exception 'EMPTY_AUDIENCE' using errcode = '23514';
  end if;

  v_pub_rev := coalesce(v_ann.publication_revision, 0) + 1;
  v_idem := coalesce(nullif(btrim(p_idempotency_key), ''), 'announcement:' || v_ann.id::text || ':' || v_pub_rev::text);

  insert into public.communication_requests (
    institute_id, announcement_id, request_type, status,
    title, content, channels, attachments, idempotency_key,
    recipient_count, student_count, member_count, guardian_count,
    eligible_in_app_count, suppressed_count,
    created_by_member_id, published_at
  ) values (
    p_institute_id, v_ann.id, 'announcement', 'published',
    v_ann.title, v_ann.content, v_ann.channels, v_ann.attachments, v_idem,
    coalesce((p_counts->>'recipient_count')::integer, 0),
    coalesce((p_counts->>'student_count')::integer, 0),
    coalesce((p_counts->>'member_count')::integer, 0),
    coalesce((p_counts->>'guardian_count')::integer, 0),
    coalesce((p_counts->>'eligible_in_app_count')::integer, 0),
    coalesce((p_counts->>'suppressed_count')::integer, 0),
    p_actor_member_id, v_now
  )
  returning * into v_req;

  insert into public.communication_request_recipients (
    institute_id, request_id, recipient_type,
    student_id, member_id, guardian_slot, destination_hash,
    in_app_eligible, eligibility_status, eligibility_reason, channel_summary
  )
  select
    p_institute_id,
    v_req.id,
    r->>'recipient_type',
    nullif(r->>'student_id', '')::uuid,
    nullif(r->>'member_id', '')::uuid,
    nullif(r->>'guardian_slot', '')::integer,
    nullif(r->>'destination_hash', ''),
    coalesce((r->>'in_app_eligible')::boolean, false),
    r->>'eligibility_status',
    r->>'eligibility_reason',
    coalesce(r->'channel_summary', '{}'::jsonb)
  from jsonb_array_elements(p_recipients) as r
  on conflict do nothing;

  get diagnostics v_inserted_count = row_count;

  update public.institute_announcements
  set status = 'published',
      publication_revision = v_pub_rev,
      published_at = v_now,
      published_by = p_actor_member_id,
      updated_by = p_actor_member_id,
      revision = revision + 1
  where institute_id = p_institute_id and id = p_announcement_id;

  select e.event_id into v_event_id
  from private.enqueue_shared_outbox_event(
    p_institute_id,
    'announcement.published',
    'announcement',
    v_ann.id,
    1,
    jsonb_build_object('revision', v_pub_rev, 'source', p_source),
    'announcement.published:' || v_ann.id::text || ':' || v_pub_rev::text,
    null
  ) as e;

  return jsonb_build_object(
    'already_published', false,
    'announcement_id', v_ann.id,
    'status', 'published',
    'publication_revision', v_pub_rev,
    'published_at', v_now,
    'request_id', v_req.id,
    'recipient_count', v_inserted_count,
    'outbox_event_id', v_event_id
  );
end;
$$;
revoke all on function public.service_publish_announcement(uuid, uuid, uuid, jsonb, jsonb, text, text)
  from public, anon, authenticated;
grant execute on function public.service_publish_announcement(uuid, uuid, uuid, jsonb, jsonb, text, text)
  to service_role;

-- ============================================================================
-- 8. Worker handler RPC for announcement.published@1 (service_role only)
-- ============================================================================
create or replace function public.service_handle_announcement_published_notification(
  p_event_id uuid,
  p_worker_id text,
  p_fencing_token bigint
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_event public.shared_outbox_events%rowtype;
  v_ann public.institute_announcements%rowtype;
  v_req public.communication_requests%rowtype;
  v_event_key text;
  v_message text;
  v_action jsonb;
  v_now timestamptz := clock_timestamp();
begin
  select * into v_event
  from public.shared_outbox_events
  where id = p_event_id
  for update;

  if not found
     or v_event.status <> 'processing'
     or v_event.event_type <> 'announcement.published'
     or v_event.event_version <> 1
     or v_event.aggregate_type <> 'announcement'
     or v_event.locked_by <> p_worker_id
     or v_event.fencing_token <> p_fencing_token
     or v_event.locked_until <= v_now then
    return false;
  end if;

  select * into v_ann
  from public.institute_announcements
  where institute_id = v_event.institute_id and id = v_event.aggregate_id
  for share;

  if not found then
    raise exception 'ANNOUNCEMENT_EVENT_AGGREGATE_NOT_FOUND' using errcode = 'P0002';
  end if;

  -- Revalidate publication state and expiration before generating notifications.
  if v_ann.status = 'published' and (v_ann.expires_at is null or v_ann.expires_at > v_now) then
    select * into v_req
    from public.communication_requests
    where institute_id = v_ann.institute_id and announcement_id = v_ann.id;

    if not found then
      raise exception 'ANNOUNCEMENT_REQUEST_NOT_FOUND' using errcode = 'P0002';
    end if;

    v_event_key := 'announcement_published:' || v_ann.id::text || ':' || v_ann.publication_revision::text;
    v_message := left(btrim(v_ann.content), 2000);
    v_action := jsonb_build_object('resource_type', 'announcement', 'resource_id', v_ann.id, 'action', 'view');

    -- Student in-app notifications (revalidates current active student + auth linkage)
    insert into public.institute_notifications (
      institute_id, announcement_id, student_id, notification_type,
      title, message, event_key, action_data, expires_at
    )
    select
      v_ann.institute_id, v_ann.id, r.student_id, 'announcement',
      v_ann.title, v_message, v_event_key, v_action, v_ann.expires_at
    from public.communication_request_recipients r
    join public.students s
      on s.institute_id = r.institute_id and s.id = r.student_id
    where r.institute_id = v_ann.institute_id
      and r.request_id = v_req.id
      and r.recipient_type = 'student'
      and r.in_app_eligible = true
      and s.status = 'active'
      and s.auth_id is not null
    on conflict (institute_id, student_id, event_key) where student_id is not null do nothing;

    -- Member in-app notifications (revalidates current active membership + auth linkage)
    insert into public.institute_notifications (
      institute_id, announcement_id, member_id, notification_type,
      title, message, event_key, action_data, expires_at
    )
    select
      v_ann.institute_id, v_ann.id, r.member_id, 'announcement',
      v_ann.title, v_message, v_event_key, v_action, v_ann.expires_at
    from public.communication_request_recipients r
    join public.institute_members m
      on m.institute_id = r.institute_id and m.id = r.member_id
    where r.institute_id = v_ann.institute_id
      and r.request_id = v_req.id
      and r.recipient_type = 'member'
      and r.in_app_eligible = true
      and m.status = 'active'
      and m.auth_id is not null
    on conflict (institute_id, member_id, event_key) where member_id is not null do nothing;

    update public.communication_requests
    set status = 'completed'
    where institute_id = v_ann.institute_id and id = v_req.id and status = 'published';
  end if;

  update public.shared_outbox_events
  set status = 'processed',
      locked_by = null,
      locked_until = null,
      processed_at = clock_timestamp(),
      last_error = null
  where id = p_event_id
    and status = 'processing'
    and locked_by = p_worker_id
    and fencing_token = p_fencing_token
    and locked_until > clock_timestamp();

  return found;
end;
$$;
revoke all on function public.service_handle_announcement_published_notification(uuid, text, bigint)
  from public, anon, authenticated;
grant execute on function public.service_handle_announcement_published_notification(uuid, text, bigint)
  to service_role;
