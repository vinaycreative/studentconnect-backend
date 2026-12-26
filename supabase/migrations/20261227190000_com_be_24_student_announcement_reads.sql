create or replace function public.service_list_student_visible_announcements(
  p_institute_id uuid,
  p_student_id uuid,
  p_now timestamptz,
  p_limit integer,
  p_offset integer
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_total bigint;
  v_announcements jsonb;
begin
  if coalesce(auth.role(),'') <> 'service_role' then
    raise exception 'STUDENT_ANNOUNCEMENTS_SERVICE_ROLE_REQUIRED' using errcode='42501';
  end if;
  if p_institute_id is null or p_student_id is null or p_now is null
     or p_limit is null or p_limit not between 1 and 100
     or p_offset is null or p_offset not between 0 and 1000000 then
    raise exception 'STUDENT_ANNOUNCEMENT_PAGE_INVALID' using errcode='22023';
  end if;
  if not exists(
    select 1 from public.students s
    where s.institute_id=p_institute_id and s.id=p_student_id and s.status='active'
  ) then
    return jsonb_build_object('announcements','[]'::jsonb,'total',0);
  end if;

  with visible as (
    select distinct a.id,a.institute_id,a.title,a.content,a.attachments,a.priority,a.published_at,
      a.expires_at,a.publication_revision,a.corrected_from_announcement_id
    from public.communication_request_recipients rr
    join public.communication_requests r on r.institute_id=rr.institute_id and r.id=rr.request_id
    join public.institute_announcements a on a.institute_id=r.institute_id and a.id=r.announcement_id
    where rr.institute_id=p_institute_id and rr.recipient_type='student' and rr.student_id=p_student_id
      and a.status='published' and (a.expires_at is null or a.expires_at>p_now)
  )
  select count(*) into v_total from visible;

  with visible as (
    select distinct a.id,a.institute_id,a.title,a.content,a.attachments,a.priority,a.published_at,
      a.expires_at,a.publication_revision,a.corrected_from_announcement_id
    from public.communication_request_recipients rr
    join public.communication_requests r on r.institute_id=rr.institute_id and r.id=rr.request_id
    join public.institute_announcements a on a.institute_id=r.institute_id and a.id=r.announcement_id
    where rr.institute_id=p_institute_id and rr.recipient_type='student' and rr.student_id=p_student_id
      and a.status='published' and (a.expires_at is null or a.expires_at>p_now)
  ), paged as (
    select * from visible order by published_at desc,id desc limit p_limit offset p_offset
  )
  select coalesce(jsonb_agg(to_jsonb(p) order by p.published_at desc,p.id desc),'[]'::jsonb)
    into v_announcements from paged p;
  return jsonb_build_object('announcements',v_announcements,'pagination',jsonb_build_object(
    'limit',p_limit,'offset',p_offset,'total',v_total,
    'has_more',p_offset+jsonb_array_length(v_announcements)<v_total
  ));
end $$;

revoke all on function public.service_list_student_visible_announcements(uuid,uuid,timestamptz,integer,integer) from public,anon,authenticated;
grant execute on function public.service_list_student_visible_announcements(uuid,uuid,timestamptz,integer,integer) to service_role;
