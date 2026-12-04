-- Milestone 01 remediation follow-ups
-- Supplies the professor branch-scope helper used by the authorization-aware
-- academic summary RPCs introduced in 20261204120000.

create or replace function private.professor_has_active_batch_branch(
  p_institute_id uuid,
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
    from public.institute_professors p
    inner join public.institute_members m
      on m.institute_id = p.institute_id
     and m.id = p.member_id
    inner join public.academic_professor_batch_assignments a
      on a.institute_id = p.institute_id
     and a.professor_id = p.id
    inner join public.academic_batches b
      on b.institute_id = a.institute_id
     and b.id = a.batch_id
    inner join public.institute_branches br
      on br.institute_id = b.institute_id
     and br.id = b.branch_id
    where p.institute_id = p_institute_id
      and p.member_id = private.current_institute_member_id(p_institute_id)
      and p.status = 'active'
      and m.status = 'active'
      and a.status = 'active'
      and b.branch_id = p_branch_id
      and b.status in ('upcoming', 'active')
      and br.status = 'active'
  );
$$;

revoke all on function private.professor_has_active_batch_branch(uuid, uuid)
  from public, anon, authenticated;
