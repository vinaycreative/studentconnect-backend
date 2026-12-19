alter table public.academic_exams
  add column rankings_enabled boolean not null default false,
  add column ranking_scopes text[] not null default '{}',
  add column ranking_visibility text not null default 'private';
alter table public.academic_exams add constraint chk_exam_ranking_scopes
  check (ranking_scopes <@ array['batch','branch','institute']::text[]);
alter table public.academic_exams add constraint chk_exam_ranking_enabled_scopes
  check ((rankings_enabled and cardinality(ranking_scopes)>0) or (not rankings_enabled and cardinality(ranking_scopes)=0));
alter table public.academic_exams add constraint chk_exam_ranking_visibility check(ranking_visibility in ('private','own_rank','full_leaderboard'));

create table public.academic_exam_rankings (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  exam_id uuid not null,
  scope_type text not null check(scope_type in ('batch','branch','institute')),
  batch_id uuid,
  branch_id uuid,
  version integer not null,
  status text not null default 'finalized' check(status in ('finalized','superseded')),
  participant_count integer not null,
  finalized_by uuid not null,
  finalized_at timestamptz not null default now(),
  superseded_by uuid,
  superseded_at timestamptz,
  constraint fk_exam_rank_institute foreign key(institute_id) references public.institutes(id) on delete restrict,
  constraint fk_exam_rank_exam foreign key(institute_id,exam_id) references public.academic_exams(institute_id,id) on delete restrict,
  constraint fk_exam_rank_batch foreign key(institute_id,batch_id) references public.academic_batches(institute_id,id) on delete restrict,
  constraint fk_exam_rank_branch foreign key(institute_id,branch_id) references public.institute_branches(institute_id,id) on delete restrict,
  constraint fk_exam_rank_finalizer foreign key(institute_id,finalized_by) references public.institute_members(institute_id,id) on delete restrict,
  constraint uq_exam_rank_tenant_id unique(institute_id,id),
  constraint uq_exam_rank_version unique(exam_id,scope_type,batch_id,branch_id,version),
  constraint chk_exam_rank_scope_ref check ((scope_type='institute' and batch_id is null and branch_id is null) or (scope_type='batch' and batch_id is not null and branch_id is null) or (scope_type='branch' and branch_id is not null and batch_id is null)),
  constraint chk_exam_rank_counts check(version>0 and participant_count>=0),
  constraint chk_exam_rank_supersede_pair check((status='superseded')=(superseded_at is not null))
);
create unique index uq_exam_rank_current_scope on public.academic_exam_rankings(exam_id,scope_type,coalesce(batch_id,'00000000-0000-0000-0000-000000000000'::uuid),coalesce(branch_id,'00000000-0000-0000-0000-000000000000'::uuid)) where status='finalized';
create index idx_exam_rank_lookup on public.academic_exam_rankings(institute_id,exam_id,scope_type,status,finalized_at desc);

create table public.academic_exam_ranking_entries (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  ranking_id uuid not null,
  student_id uuid not null,
  enrollment_id uuid not null,
  batch_assignment_id uuid not null,
  batch_id uuid not null,
  branch_id uuid not null,
  rank integer not null,
  obtained_marks numeric(10,2) not null,
  maximum_marks numeric(10,2) not null,
  percentage numeric(6,2) not null,
  constraint fk_exam_rank_entry_run foreign key(institute_id,ranking_id) references public.academic_exam_rankings(institute_id,id) on delete restrict,
  constraint fk_exam_rank_entry_student foreign key(institute_id,student_id) references public.students(institute_id,id) on delete restrict,
  constraint fk_exam_rank_entry_enrollment foreign key(institute_id,enrollment_id) references public.student_enrollments(institute_id,id) on delete restrict,
  constraint fk_exam_rank_entry_assignment foreign key(institute_id,batch_assignment_id) references public.student_batch_assignments(institute_id,id) on delete restrict,
  constraint uq_exam_rank_entry_tenant_id unique(institute_id,id),
  constraint uq_exam_rank_entry_member unique(ranking_id,enrollment_id),
  constraint chk_exam_rank_entry check(rank>0 and maximum_marks>0)
);
create index idx_exam_rank_entries_order on public.academic_exam_ranking_entries(institute_id,ranking_id,rank,student_id);
create index idx_exam_rank_entries_student on public.academic_exam_ranking_entries(institute_id,student_id,ranking_id);

create table public.academic_exam_rewards (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  exam_id uuid not null,
  scope_type text not null check(scope_type in ('batch','branch','institute')),
  batch_id uuid,
  branch_id uuid,
  rank_from integer not null,
  rank_through integer not null,
  name text not null,
  description text,
  value_amount numeric(10,2),
  currency text,
  status text not null default 'draft' check(status in ('draft','published','cancelled')),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  published_at timestamptz,
  cancelled_at timestamptz,
  cancelled_by uuid,
  cancellation_reason text,
  constraint fk_exam_reward_exam foreign key(institute_id,exam_id) references public.academic_exams(institute_id,id) on delete restrict,
  constraint fk_exam_reward_batch foreign key(institute_id,batch_id) references public.academic_batches(institute_id,id) on delete restrict,
  constraint fk_exam_reward_branch foreign key(institute_id,branch_id) references public.institute_branches(institute_id,id) on delete restrict,
  constraint fk_exam_reward_creator foreign key(institute_id,created_by) references public.institute_members(institute_id,id) on delete restrict,
  constraint fk_exam_reward_canceller foreign key(institute_id,cancelled_by) references public.institute_members(institute_id,id) on delete restrict,
  constraint uq_exam_reward_tenant_id unique(institute_id,id),
  constraint chk_exam_reward_scope check((scope_type='institute' and batch_id is null and branch_id is null) or (scope_type='batch' and batch_id is not null and branch_id is null) or (scope_type='branch' and branch_id is not null and batch_id is null)),
  constraint chk_exam_reward_rank check(rank_from>0 and rank_through>=rank_from),
  constraint chk_exam_reward_value check((value_amount is null and currency is null) or (value_amount>=0 and currency ~ '^[A-Z]{3}$')),
  constraint chk_exam_reward_lifecycle check((status='draft' and published_at is null and cancelled_at is null and cancelled_by is null) or (status='published' and published_at is not null and cancelled_at is null) or (status='cancelled' and cancelled_at is not null and cancelled_by is not null and nullif(btrim(cancellation_reason),'') is not null))
);
create index idx_exam_rewards_exam_scope on public.academic_exam_rewards(institute_id,exam_id,scope_type,status,rank_from,rank_through);

create table public.academic_exam_reward_awards (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  reward_id uuid not null,
  ranking_id uuid not null,
  ranking_entry_id uuid not null,
  status text not null default 'pending' check(status in ('pending','confirmed','distributed','cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  confirmed_by uuid,
  confirmed_at timestamptz,
  distributed_by uuid,
  distributed_at timestamptz,
  cancellation_reason text,
  constraint fk_exam_award_reward foreign key(institute_id,reward_id) references public.academic_exam_rewards(institute_id,id) on delete restrict,
  constraint fk_exam_award_ranking foreign key(institute_id,ranking_id) references public.academic_exam_rankings(institute_id,id) on delete restrict,
  constraint fk_exam_award_entry foreign key(institute_id,ranking_entry_id) references public.academic_exam_ranking_entries(institute_id,id) on delete restrict,
  constraint fk_exam_award_confirmer foreign key(institute_id,confirmed_by) references public.institute_members(institute_id,id) on delete restrict,
  constraint fk_exam_award_distributor foreign key(institute_id,distributed_by) references public.institute_members(institute_id,id) on delete restrict,
  constraint uq_exam_reward_award unique(reward_id,ranking_entry_id),
  constraint chk_exam_award_confirm check((status not in ('confirmed','distributed') or (confirmed_by is not null and confirmed_at is not null)) and (status<>'distributed' or (distributed_by is not null and distributed_at is not null)))
);
create index idx_exam_awards_status on public.academic_exam_reward_awards(institute_id,status,created_at);

alter table public.academic_exam_rankings enable row level security;
alter table public.academic_exam_ranking_entries enable row level security;
alter table public.academic_exam_rewards enable row level security;
alter table public.academic_exam_reward_awards enable row level security;
revoke all on public.academic_exam_rankings,public.academic_exam_ranking_entries,public.academic_exam_rewards,public.academic_exam_reward_awards from anon,authenticated;
grant select on public.academic_exam_rankings,public.academic_exam_ranking_entries,public.academic_exam_rewards,public.academic_exam_reward_awards to authenticated;
create policy exam_rankings_staff_read on public.academic_exam_rankings for select to authenticated using(private.can_access_academic_exam(institute_id,exam_id));
create policy exam_rank_entries_staff_read on public.academic_exam_ranking_entries for select to authenticated using(exists(select 1 from public.academic_exam_rankings r where r.institute_id=academic_exam_ranking_entries.institute_id and r.id=academic_exam_ranking_entries.ranking_id and private.can_access_academic_exam(r.institute_id,r.exam_id)));
create policy exam_rewards_staff_read on public.academic_exam_rewards for select to authenticated using(private.can_access_academic_exam(institute_id,exam_id));
create policy exam_awards_staff_read on public.academic_exam_reward_awards for select to authenticated using(exists(select 1 from public.academic_exam_rewards r where r.institute_id=academic_exam_reward_awards.institute_id and r.id=academic_exam_reward_awards.reward_id and private.can_access_academic_exam(r.institute_id,r.exam_id)));

create or replace function public.configure_academic_exam_rankings(p_institute_id uuid,p_exam_id uuid,p_enabled boolean,p_scopes text[],p_visibility text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_exam public.academic_exams%rowtype;
begin
  if p_institute_id not in(select private.user_institute_ids()) then raise exception 'INSTITUTE_ACCESS_DENIED' using errcode='42501'; end if;
  if not private.has_institute_permission(p_institute_id,'academic.exams.manage') then raise exception 'PERMISSION_DENIED' using errcode='42501'; end if;
  perform private.assert_institute_subscription_active(p_institute_id); perform private.assert_institute_feature_enabled(p_institute_id,'academic.enabled');
  select * into v_exam from public.academic_exams where institute_id=p_institute_id and id=p_exam_id for update;
  if not found then raise exception 'EXAM_NOT_FOUND' using errcode='P0002'; end if;
  if v_exam.status<>'draft' then raise exception 'EXAM_IMMUTABLE' using errcode='55000'; end if;
  if v_exam.purpose='practice' and p_enabled then raise exception 'PRACTICE_RANKING_NOT_ALLOWED' using errcode='23514'; end if;
  if p_enabled and (coalesce(array_length(p_scopes,1),0)=0 or exists(select 1 from unnest(p_scopes) s where s not in('batch','branch','institute'))) then raise exception 'EXAM_RANKING_SCOPES_INVALID' using errcode='22023'; end if;
  if p_enabled and cardinality(p_scopes)<>cardinality(array(select distinct unnest(p_scopes))) then raise exception 'EXAM_RANKING_SCOPES_INVALID' using errcode='22023'; end if;
  if not p_enabled and coalesce(array_length(p_scopes,1),0)>0 then raise exception 'EXAM_RANKING_SCOPES_INVALID' using errcode='22023'; end if;
  if p_visibility not in('private','own_rank','full_leaderboard') then raise exception 'EXAM_RANKING_VISIBILITY_INVALID' using errcode='22023'; end if;
  update public.academic_exams set rankings_enabled=p_enabled,ranking_scopes=coalesce(p_scopes,'{}'),ranking_visibility=p_visibility where institute_id=p_institute_id and id=p_exam_id;
  return jsonb_build_object('exam_id',p_exam_id,'rankings_enabled',p_enabled,'ranking_scopes',coalesce(p_scopes,'{}'),'ranking_visibility',p_visibility);
end $$;
revoke all on function public.configure_academic_exam_rankings(uuid,uuid,boolean,text[],text) from public,anon;
grant execute on function public.configure_academic_exam_rankings(uuid,uuid,boolean,text[],text) to authenticated;

create or replace function public.finalize_academic_exam_rankings(p_institute_id uuid,p_exam_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_exam public.academic_exams%rowtype; v_member uuid; v_scope text; v_scope_id uuid; v_rank_id uuid; v_count integer; v_created integer:=0;
begin
  if p_institute_id not in(select private.user_institute_ids()) then raise exception 'INSTITUTE_ACCESS_DENIED' using errcode='42501'; end if;
  if not private.has_institute_permission(p_institute_id,'academic.exams.manage') then raise exception 'PERMISSION_DENIED' using errcode='42501'; end if;
  select * into v_exam from public.academic_exams where institute_id=p_institute_id and id=p_exam_id for update;
  if not found then raise exception 'EXAM_NOT_FOUND' using errcode='P0002'; end if;
  if not private.can_access_academic_exam(p_institute_id,p_exam_id) then raise exception 'EXAM_SCOPE_DENIED' using errcode='42501'; end if;
  if not v_exam.rankings_enabled then raise exception 'EXAM_RANKINGS_DISABLED' using errcode='55000'; end if;
  if v_exam.purpose='practice' or v_exam.status<>'completed' or v_exam.results_published_at is null then raise exception 'EXAM_RANKING_NOT_READY' using errcode='55000'; end if;
  if v_exam.delivery_mode='online' and v_exam.availability_ends_at>now() then raise exception 'EXAM_NOT_CLOSED' using errcode='55000'; end if;
  if exists(select 1 from public.academic_student_exam_results r join public.academic_exam_subjects p on p.institute_id=r.institute_id and p.id=r.exam_subject_id where r.institute_id=p_institute_id and p.exam_id=p_exam_id and (r.attendance_status='pending' or (r.attendance_status='present' and r.marks_obtained is null))) then raise exception 'EXAM_RESULTS_INCOMPLETE' using errcode='55000'; end if;
  v_member:=private.current_institute_member_id(p_institute_id);
  for v_scope in select unnest(v_exam.ranking_scopes) loop
    for v_scope_id in
      select distinct case when v_scope='batch' then b.id when v_scope='branch' then b.branch_id else null end
      from public.academic_student_exam_results r join public.academic_exam_subjects p on p.institute_id=r.institute_id and p.id=r.exam_subject_id
      join public.student_batch_assignments ba on ba.institute_id=r.institute_id and ba.id=r.batch_assignment_id
      join public.academic_batches b on b.institute_id=ba.institute_id and b.id=ba.batch_id
      where r.institute_id=p_institute_id and p.exam_id=p_exam_id and r.attendance_status in('present','absent')
        and ((v_scope='batch') or (v_scope='branch') or (v_scope='institute'))
      union select null::uuid where v_scope='institute'
    loop
      if v_scope='institute' then v_scope_id:=null; end if;
      select count(*) into v_count from public.academic_exam_rankings where institute_id=p_institute_id and exam_id=p_exam_id and scope_type=v_scope and coalesce(batch_id,branch_id) is not distinct from v_scope_id and status='finalized';
      insert into public.academic_exam_rankings(institute_id,exam_id,scope_type,batch_id,branch_id,version,status,participant_count,finalized_by)
      values(p_institute_id,p_exam_id,v_scope,case when v_scope='batch' then v_scope_id end,case when v_scope='branch' then v_scope_id end,v_count+1,'finalized',0,v_member) returning id into v_rank_id;
      with paper_totals as (
        select e.student_id,e.id enrollment_id,sum(r.marks_obtained) obtained,sum(p.max_marks) maximum,
          bool_and(r.attendance_status='present' and r.marks_obtained is not null) complete
        from public.academic_student_exam_results r join public.academic_exam_subjects p on p.institute_id=r.institute_id and p.id=r.exam_subject_id
        join public.student_enrollments e on e.institute_id=r.institute_id and e.id=r.enrollment_id
        where r.institute_id=p_institute_id and p.exam_id=p_exam_id
        group by e.student_id,e.id
        having count(*)=(select count(*) from public.academic_exam_subjects p2 where p2.institute_id=p_institute_id and p2.exam_id=p_exam_id)
          and bool_and(r.attendance_status='present' and r.marks_obtained is not null)
      ), memberships as (
        select distinct r.enrollment_id,ba.batch_id,b.branch_id,ba.id assignment_id
        from public.academic_student_exam_results r join public.academic_exam_subjects p on p.institute_id=r.institute_id and p.id=r.exam_subject_id
        join public.student_batch_assignments ba on ba.institute_id=r.institute_id and ba.id=r.batch_assignment_id
        join public.academic_batches b on b.institute_id=ba.institute_id and b.id=ba.batch_id
        where r.institute_id=p_institute_id and p.exam_id=p_exam_id
      ), candidates as (
        select t.student_id,t.enrollment_id,m.assignment_id,m.batch_id,m.branch_id,t.obtained,t.maximum,round(t.obtained*100/t.maximum,2) percentage
        from paper_totals t join memberships m on m.enrollment_id=t.enrollment_id
        where (v_scope='institute') or (v_scope='batch' and m.batch_id=v_scope_id) or (v_scope='branch' and m.branch_id=v_scope_id)
      ), ranked as (
        select *,rank() over(order by obtained desc) rank from candidates
      )
      insert into public.academic_exam_ranking_entries(institute_id,ranking_id,student_id,enrollment_id,batch_assignment_id,batch_id,branch_id,rank,obtained_marks,maximum_marks,percentage)
      select p_institute_id,v_rank_id,student_id,enrollment_id,assignment_id,batch_id,branch_id,rank,obtained,maximum,percentage from ranked;
      get diagnostics v_count=row_count;
      update public.academic_exam_rankings set participant_count=v_count where id=v_rank_id;
      v_created:=v_created+1;
      insert into public.academic_exam_reward_awards(institute_id,reward_id,ranking_id,ranking_entry_id)
      select p_institute_id,re.id,v_rank_id,entry.id
      from public.academic_exam_rewards re join public.academic_exam_ranking_entries entry on entry.institute_id=re.institute_id and entry.ranking_id=v_rank_id
      where re.institute_id=p_institute_id and re.exam_id=p_exam_id and re.status='published' and re.scope_type=v_scope
        and entry.rank between re.rank_from and re.rank_through
        and (v_scope='institute' or (v_scope='batch' and re.batch_id=v_scope_id) or (v_scope='branch' and re.branch_id=v_scope_id))
      on conflict(reward_id,ranking_entry_id) do nothing;
    end loop;
  end loop;
  return jsonb_build_object('exam_id',p_exam_id,'rankings_created',v_created);
end $$;
revoke all on function public.finalize_academic_exam_rankings(uuid,uuid) from public,anon;
grant execute on function public.finalize_academic_exam_rankings(uuid,uuid) to authenticated;
