-- BE-04: use scalar projections for the visit list payload to avoid composite-row alias ambiguity.
create or replace function public.list_institute_attendance_visits(
  p_institute_id uuid,
  p_branch_id uuid default null,
  p_attendance_date date default null,
  p_student_id uuid default null,
  p_open_only boolean default false,
  p_limit integer default 50,
  p_offset integer default 0
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_total bigint; v_visits jsonb;
begin
  if p_institute_id not in (select private.user_institute_ids())
     or not (private.has_institute_permission(p_institute_id, 'institute.attendance.read')
       or private.has_institute_permission(p_institute_id, 'institute.attendance.manage')
       or private.has_institute_permission(p_institute_id, 'institute.attendance.correct')) then
    raise exception 'ATTENDANCE_ACCESS_DENIED' using errcode = '42501';
  end if;
  perform private.assert_institute_subscription_active(p_institute_id);
  perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');
  if p_limit < 1 or p_limit > 100 or p_offset < 0 then raise exception 'ATTENDANCE_INVALID_PAYLOAD' using errcode = '22023'; end if;
  if p_branch_id is not null and not private.has_branch_access(p_institute_id, p_branch_id) then
    raise exception 'ATTENDANCE_BRANCH_ACCESS_DENIED' using errcode = '42501';
  end if;

  select count(*) into v_total
  from public.institute_attendance_visits v
  where v.institute_id = p_institute_id
    and (p_branch_id is null or v.branch_id = p_branch_id)
    and (p_attendance_date is null or v.attendance_date = p_attendance_date)
    and (p_student_id is null or v.student_id = p_student_id)
    and (not p_open_only or v.status = 'open')
    and v.status <> 'voided'
    and v.branch_id in (select private.authorized_branch_ids(p_institute_id));

  select coalesce(jsonb_agg(jsonb_build_object(
      'visit', q.visit,
      'student', jsonb_build_object(
        'id', q.student_id,
        'student_code', q.student_code,
        'name', concat_ws(' ', q.first_name, q.last_name),
        'photo_url', q.photo_url
      ),
      'branch', jsonb_build_object('id', q.branch_id, 'code', q.branch_code, 'name', q.branch_name)
    ) order by q.checked_in_at desc, q.visit_id), '[]'::jsonb) into v_visits
  from (
    select to_jsonb(v) as visit, v.id as visit_id, v.checked_in_at,
      v.branch_id, s.id as student_id, s.student_code, s.first_name, s.last_name, s.photo_url,
      b.code as branch_code, b.name as branch_name
    from public.institute_attendance_visits v
    join public.students s on s.institute_id = v.institute_id and s.id = v.student_id
    join public.institute_branches b on b.institute_id = v.institute_id and b.id = v.branch_id
    where v.institute_id = p_institute_id
      and (p_branch_id is null or v.branch_id = p_branch_id)
      and (p_attendance_date is null or v.attendance_date = p_attendance_date)
      and (p_student_id is null or v.student_id = p_student_id)
      and (not p_open_only or v.status = 'open')
      and v.status <> 'voided'
      and v.branch_id in (select private.authorized_branch_ids(p_institute_id))
    order by v.checked_in_at desc, v.id
    limit p_limit offset p_offset
  ) q;
  return jsonb_build_object('visits', v_visits, 'total', v_total);
end;
$$;
revoke all on function public.list_institute_attendance_visits(uuid, uuid, date, uuid, boolean, integer, integer) from public, anon;
grant execute on function public.list_institute_attendance_visits(uuid, uuid, date, uuid, boolean, integer, integer) to authenticated;
