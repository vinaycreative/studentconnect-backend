-- BE-13: Academic Performance & Reporting (read-only SQL aggregation RPCs).
-- Reuses existing BE-01 through BE-12 tables and approved rules (DEC-2026-033/035/037/040/041/042).
-- No new tables, materialized views, or caching infrastructure added.

create or replace function private.restricted_academic_professor_id(p_institute_id uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_member uuid;
  v_professor uuid;
begin
  if private.is_institute_owner(p_institute_id) then
    return null;
  end if;

  v_member := private.current_institute_member_id(p_institute_id);
  if v_member is null then
    return null;
  end if;

  if exists (
    select 1
    from public.institute_member_roles mr
    join public.institute_roles r on r.institute_id = mr.institute_id and r.id = mr.role_id
    where mr.institute_id = p_institute_id
      and mr.member_id = v_member
      and r.system_key = 'administrator'
  ) then
    return null;
  end if;

  select p.id into v_professor
  from public.institute_professors p
  where p.institute_id = p_institute_id
    and p.member_id = v_member
    and p.status = 'active';

  return v_professor;
end;
$$;

revoke all on function private.restricted_academic_professor_id(uuid) from public, anon, authenticated;

create or replace function private.assert_academic_reporting_access(p_institute_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_institute_id not in (select private.user_institute_ids()) then
    raise exception 'INSTITUTE_ACCESS_DENIED' using errcode = '42501';
  end if;

  if not (
    private.has_institute_permission(p_institute_id, 'academic.attendance.read')
    or private.has_institute_permission(p_institute_id, 'academic.attendance.manage')
    or private.has_institute_permission(p_institute_id, 'academic.assignments.read')
    or private.has_institute_permission(p_institute_id, 'academic.assignments.manage')
    or private.has_institute_permission(p_institute_id, 'academic.exams.read')
    or private.has_institute_permission(p_institute_id, 'academic.exams.manage')
    or private.has_institute_permission(p_institute_id, 'academic.courses.read')
    or private.has_institute_permission(p_institute_id, 'academic.batches.read')
  ) then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;
end;
$$;

revoke all on function private.assert_academic_reporting_access(uuid) from public, anon, authenticated;

create or replace function private.professor_teaches_batch(
  p_institute_id uuid,
  p_professor_id uuid,
  p_batch_id uuid,
  p_from_date date default null,
  p_to_date date default null
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_professor_id is null or exists (
    select 1
    from public.academic_professor_batch_assignments pa
    where pa.institute_id = p_institute_id
      and pa.professor_id = p_professor_id
      and pa.batch_id = p_batch_id
      and pa.status = 'active'
      and (p_to_date is null or pa.start_date <= p_to_date)
      and (p_from_date is null or pa.end_date is null or pa.end_date >= p_from_date)
  );
$$;

revoke all on function private.professor_teaches_batch(uuid, uuid, uuid, date, date) from public, anon, authenticated;

-- 1. Consolidated Student Academic Performance (strictly separated per course enrollment).
create or replace function public.get_student_academic_performance(
  p_institute_id uuid,
  p_student_id uuid,
  p_course_id uuid default null,
  p_batch_id uuid default null,
  p_subject_id uuid default null,
  p_from_date date default null,
  p_to_date date default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_student public.students%rowtype;
  v_professor uuid;
  v_tz text;
  v_enrollments jsonb;
begin
  perform private.assert_academic_reporting_access(p_institute_id);
  if p_from_date is not null and p_to_date is not null and p_to_date < p_from_date then
    raise exception 'INVALID_DATE_RANGE' using errcode = '22023';
  end if;

  select * into v_student
  from public.students s
  where s.institute_id = p_institute_id and s.id = p_student_id;
  if not found then
    raise exception 'STUDENT_NOT_FOUND' using errcode = 'P0002';
  end if;

  select i.timezone into v_tz from public.institutes i where i.id = p_institute_id;
  v_professor := private.restricted_academic_professor_id(p_institute_id);

  with scoped_enrollments as (
    select
      e.id, e.enrollment_code, e.status, e.admission_date, e.completed_at, e.branch_id,
      e.course_id, c.code as course_code, c.name as course_name
    from public.student_enrollments e
    join public.academic_courses c on c.institute_id = e.institute_id and c.id = e.course_id
    where e.institute_id = p_institute_id
      and e.student_id = p_student_id
      and (p_course_id is null or e.course_id = p_course_id)
      and e.branch_id in (select private.authorized_branch_ids(p_institute_id))
      and (
        p_batch_id is null
        or exists (
          select 1 from public.student_batch_assignments ba
          where ba.institute_id = e.institute_id and ba.enrollment_id = e.id and ba.batch_id = p_batch_id
        )
      )
      and (
        v_professor is null
        or exists (
          select 1 from public.student_batch_assignments ba
          where ba.institute_id = e.institute_id
            and ba.enrollment_id = e.id
            and private.professor_teaches_batch(p_institute_id, v_professor, ba.batch_id, p_from_date, p_to_date)
        )
      )
    order by e.admission_date, e.enrollment_code
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'enrollment_id', se.id,
      'enrollment_code', se.enrollment_code,
      'status', se.status,
      'admission_date', se.admission_date,
      'completed_at', se.completed_at,
      'branch_id', se.branch_id,
      'course', jsonb_build_object('id', se.course_id, 'code', se.course_code, 'name', se.course_name),
      'batch_allocations', coalesce((
        select jsonb_agg(jsonb_build_object(
          'batch_assignment_id', ba.id,
          'batch_id', b.id,
          'batch_code', b.code,
          'batch_name', b.name,
          'start_date', ba.start_date,
          'end_date', ba.end_date
        ) order by ba.start_date, ba.id)
        from public.student_batch_assignments ba
        join public.academic_batches b on b.institute_id = ba.institute_id and b.id = ba.batch_id
        where ba.institute_id = p_institute_id
          and ba.enrollment_id = se.id
          and (p_batch_id is null or ba.batch_id = p_batch_id)
          and b.branch_id in (select private.authorized_branch_ids(p_institute_id))
          and private.professor_teaches_batch(p_institute_id, v_professor, ba.batch_id, p_from_date, p_to_date)
      ), '[]'::jsonb),
      'daily_attendance', (
        select jsonb_build_object(
          'sessions', count(distinct s.id),
          'present', count(a.id) filter (where a.status = 'present'),
          'late', count(a.id) filter (where a.status = 'late'),
          'absent', count(a.id) filter (where a.status = 'absent'),
          'excused', count(a.id) filter (where a.status = 'excused'),
          'attended', count(a.id) filter (where a.status in ('present', 'late')),
          'eligible_marks', count(a.id) filter (where a.status in ('present', 'late', 'absent')),
          'attendance_percentage', case
            when count(a.id) filter (where a.status in ('present', 'late', 'absent')) = 0 then null
            else round(100.0 * count(a.id) filter (where a.status in ('present', 'late')) / count(a.id) filter (where a.status in ('present', 'late', 'absent')), 2)
          end
        )
        from public.academic_student_attendance a
        join public.academic_attendance_sessions s on s.institute_id = a.institute_id and s.id = a.attendance_session_id
        join public.student_batch_assignments ba on ba.institute_id = a.institute_id and ba.id = a.batch_assignment_id
        join public.academic_batches b on b.institute_id = ba.institute_id and b.id = ba.batch_id
        where a.institute_id = p_institute_id
          and ba.enrollment_id = se.id
          and s.attendance_type = 'daily'
          and s.status = 'finalized'
          and (p_batch_id is null or s.batch_id = p_batch_id)
          and (p_from_date is null or s.attendance_date >= p_from_date)
          and (p_to_date is null or s.attendance_date <= p_to_date)
          and b.branch_id in (select private.authorized_branch_ids(p_institute_id))
          and private.professor_teaches_batch(p_institute_id, v_professor, s.batch_id, p_from_date, p_to_date)
      ),
      'lecture_attendance', (
        select jsonb_build_object(
          'sessions', count(distinct s.id),
          'present', count(a.id) filter (where a.status = 'present'),
          'late', count(a.id) filter (where a.status = 'late'),
          'absent', count(a.id) filter (where a.status = 'absent'),
          'excused', count(a.id) filter (where a.status = 'excused'),
          'attended', count(a.id) filter (where a.status in ('present', 'late')),
          'eligible_marks', count(a.id) filter (where a.status in ('present', 'late', 'absent')),
          'attendance_percentage', case
            when count(a.id) filter (where a.status in ('present', 'late', 'absent')) = 0 then null
            else round(100.0 * count(a.id) filter (where a.status in ('present', 'late')) / count(a.id) filter (where a.status in ('present', 'late', 'absent')), 2)
          end,
          'by_subject', coalesce((
            select jsonb_agg(sub_row order by sub_row->>'subject_name' nulls last)
            from (
              select jsonb_build_object(
                'subject_id', l2.subject_id,
                'subject_code', sub.code,
                'subject_name', sub.name,
                'sessions', count(distinct s2.id),
                'present', count(a2.id) filter (where a2.status = 'present'),
                'late', count(a2.id) filter (where a2.status = 'late'),
                'absent', count(a2.id) filter (where a2.status = 'absent'),
                'excused', count(a2.id) filter (where a2.status = 'excused'),
                'attended', count(a2.id) filter (where a2.status in ('present', 'late')),
                'eligible_marks', count(a2.id) filter (where a2.status in ('present', 'late', 'absent')),
                'attendance_percentage', case
                  when count(a2.id) filter (where a2.status in ('present', 'late', 'absent')) = 0 then null
                  else round(100.0 * count(a2.id) filter (where a2.status in ('present', 'late')) / count(a2.id) filter (where a2.status in ('present', 'late', 'absent')), 2)
                end
              ) as sub_row
              from public.academic_student_attendance a2
              join public.academic_attendance_sessions s2 on s2.institute_id = a2.institute_id and s2.id = a2.attendance_session_id
              join public.academic_lectures l2 on l2.institute_id = s2.institute_id and l2.id = s2.lecture_id
              left join public.academic_subjects sub on sub.institute_id = l2.institute_id and sub.id = l2.subject_id
              join public.student_batch_assignments ba2 on ba2.institute_id = a2.institute_id and ba2.id = a2.batch_assignment_id
              join public.academic_batches b2 on b2.institute_id = ba2.institute_id and b2.id = ba2.batch_id
              where a2.institute_id = p_institute_id
                and ba2.enrollment_id = se.id
                and s2.attendance_type = 'lecture'
                and s2.status = 'finalized'
                and (p_batch_id is null or s2.batch_id = p_batch_id)
                and (p_subject_id is null or l2.subject_id = p_subject_id)
                and (p_from_date is null or s2.attendance_date >= p_from_date)
                and (p_to_date is null or s2.attendance_date <= p_to_date)
                and b2.branch_id in (select private.authorized_branch_ids(p_institute_id))
                and private.professor_teaches_batch(p_institute_id, v_professor, s2.batch_id, p_from_date, p_to_date)
              group by l2.subject_id, sub.code, sub.name
            ) grouped_sub
          ), '[]'::jsonb)
        )
        from public.academic_student_attendance a
        join public.academic_attendance_sessions s on s.institute_id = a.institute_id and s.id = a.attendance_session_id
        join public.academic_lectures l on l.institute_id = s.institute_id and l.id = s.lecture_id
        join public.student_batch_assignments ba on ba.institute_id = a.institute_id and ba.id = a.batch_assignment_id
        join public.academic_batches b on b.institute_id = ba.institute_id and b.id = ba.batch_id
        where a.institute_id = p_institute_id
          and ba.enrollment_id = se.id
          and s.attendance_type = 'lecture'
          and s.status = 'finalized'
          and (p_batch_id is null or s.batch_id = p_batch_id)
          and (p_subject_id is null or l.subject_id = p_subject_id)
          and (p_from_date is null or s.attendance_date >= p_from_date)
          and (p_to_date is null or s.attendance_date <= p_to_date)
          and b.branch_id in (select private.authorized_branch_ids(p_institute_id))
          and private.professor_teaches_batch(p_institute_id, v_professor, s.batch_id, p_from_date, p_to_date)
      ),
      'assignments', (
        with eligible_asg as (
          select distinct
            a.id, a.subject_id, a.max_marks, a.due_at, a.published_at,
            sub.id as submission_id, sub.status as submission_status,
            sub.submitted_at, sub.marks_obtained
          from public.academic_assignments a
          left join public.academic_student_assignment_submissions sub
            on sub.institute_id = a.institute_id and sub.assignment_id = a.id and sub.enrollment_id = se.id
          where a.institute_id = p_institute_id
            and a.status in ('published', 'closed')
            and (p_subject_id is null or a.subject_id = p_subject_id)
            and (p_from_date is null or (a.published_at at time zone v_tz)::date >= p_from_date)
            and (p_to_date is null or (a.published_at at time zone v_tz)::date <= p_to_date)
            and exists (
              select 1 from public.academic_assignment_targets t
              where t.institute_id = a.institute_id
                and t.assignment_id = a.id
                and (
                  (p_batch_id is null and t.enrollment_id = se.id)
                  or exists (
                    select 1 from public.student_batch_assignments ba
                    join public.academic_batches b on b.institute_id = ba.institute_id and b.id = ba.batch_id
                    where ba.institute_id = t.institute_id
                      and ba.batch_id = t.batch_id
                      and ba.enrollment_id = se.id
                      and (p_batch_id is null or ba.batch_id = p_batch_id)
                      and ba.start_date <= (a.published_at at time zone v_tz)::date
                      and (ba.end_date is null or ba.end_date >= (a.published_at at time zone v_tz)::date)
                      and b.branch_id in (select private.authorized_branch_ids(p_institute_id))
                      and private.professor_teaches_batch(p_institute_id, v_professor, ba.batch_id, p_from_date, p_to_date)
                  )
                )
            )
        )
        select jsonb_build_object(
          'eligible_assignments', count(*),
          'submitted_assignments', count(*) filter (where submission_id is not null),
          'pending_assignments', count(*) filter (where submission_id is null and (due_at is null or due_at >= now())),
          'overdue_assignments', count(*) filter (where submission_id is null and due_at is not null and due_at < now()),
          'on_time_submissions', count(*) filter (where submission_id is not null and (due_at is null or submitted_at <= due_at)),
          'late_submissions', count(*) filter (where submission_id is not null and due_at is not null and submitted_at > due_at),
          'completion_percentage', case
            when count(*) = 0 then null
            else round(100.0 * count(*) filter (where submission_id is not null) / count(*), 2)
          end,
          'evaluated_assignments', count(*) filter (where submission_status = 'evaluated'),
          'pending_evaluations', count(*) filter (where submission_status = 'submitted'),
          'awarded_marks', coalesce(sum(marks_obtained) filter (where submission_status = 'evaluated' and max_marks is not null), 0),
          'max_marks', coalesce(sum(max_marks) filter (where submission_status = 'evaluated' and max_marks is not null), 0),
          'grading_percentage', case
            when coalesce(sum(max_marks) filter (where submission_status = 'evaluated' and max_marks is not null), 0) = 0 then null
            else round(100.0 * coalesce(sum(marks_obtained) filter (where submission_status = 'evaluated' and max_marks is not null), 0)
              / sum(max_marks) filter (where submission_status = 'evaluated' and max_marks is not null), 2)
          end
        ) from eligible_asg
      ),
      'examinations', (
        with paper_rows as (
          select
            e.id as exam_id, e.name as exam_name, e.exam_type, e.start_date, e.end_date, e.results_published_at,
            s.id as exam_subject_id, s.subject_id, s.title as paper_title, s.max_marks, s.passing_marks,
            sub.code as subject_code, sub.name as subject_name,
            r.attendance_status, r.marks_obtained, r.batch_assignment_id, ba.batch_id,
            case
              when r.attendance_status = 'excused' then false
              when r.attendance_status in ('present', 'absent') then true
              else false
            end as counted,
            case when r.attendance_status = 'absent' then 0::numeric else r.marks_obtained end as effective_marks,
            case
              when r.attendance_status = 'absent' then 'failed'
              when r.attendance_status = 'excused' then 'excused'
              when r.attendance_status = 'present' and s.passing_marks is not null and r.marks_obtained < s.passing_marks then 'failed'
              when r.attendance_status = 'present' and s.passing_marks is not null then 'passed'
              else 'scored'
            end as outcome
          from public.academic_student_exam_results r
          join public.academic_exam_subjects s on s.institute_id = r.institute_id and s.id = r.exam_subject_id
          join public.academic_exams e on e.institute_id = s.institute_id and e.id = s.exam_id
          join public.student_batch_assignments ba on ba.institute_id = r.institute_id and ba.id = r.batch_assignment_id
          join public.academic_batches b on b.institute_id = ba.institute_id and b.id = ba.batch_id
          left join public.academic_subjects sub on sub.institute_id = s.institute_id and sub.id = s.subject_id
          where r.institute_id = p_institute_id
            and r.enrollment_id = se.id
            and e.status = 'completed'
            and e.results_published_at is not null
            and (p_batch_id is null or ba.batch_id = p_batch_id)
            and (p_subject_id is null or s.subject_id = p_subject_id)
            and (p_from_date is null or e.end_date >= p_from_date)
            and (p_to_date is null or e.start_date <= p_to_date)
            and b.branch_id in (select private.authorized_branch_ids(p_institute_id))
            and private.professor_teaches_batch(p_institute_id, v_professor, ba.batch_id, p_from_date, p_to_date)
        ), exam_agg as (
          select
            exam_id, exam_name, exam_type, start_date, end_date, results_published_at,
            coalesce(sum(effective_marks) filter (where counted), 0) as obtained_marks,
            coalesce(sum(max_marks) filter (where counted), 0) as max_marks,
            case
              when coalesce(sum(max_marks) filter (where counted), 0) = 0 then null
              else round(100.0 * coalesce(sum(effective_marks) filter (where counted), 0) / sum(max_marks) filter (where counted), 2)
            end as percentage,
            case
              when count(*) filter (where outcome = 'failed') > 0 then 'failed'
              when coalesce(sum(max_marks) filter (where counted), 0) = 0 then 'excused'
              else 'passed'
            end as result_status,
            jsonb_agg(jsonb_build_object(
              'exam_subject_id', exam_subject_id,
              'subject_id', subject_id,
              'subject_name', subject_name,
              'title', paper_title,
              'attendance_status', attendance_status,
              'marks_obtained', marks_obtained,
              'max_marks', max_marks,
              'passing_marks', passing_marks,
              'outcome', outcome
            ) order by exam_subject_id) as papers
          from paper_rows
          group by exam_id, exam_name, exam_type, start_date, end_date, results_published_at
        )
        select jsonb_build_object(
          'published_exams', (select count(*) from exam_agg),
          'passed', (select count(*) from exam_agg where result_status = 'passed'),
          'failed', (select count(*) from exam_agg where result_status = 'failed'),
          'excused', (select count(*) from exam_agg where result_status = 'excused'),
          'total_obtained_marks', coalesce((select sum(effective_marks) from paper_rows where counted), 0),
          'total_max_marks', coalesce((select sum(max_marks) from paper_rows where counted), 0),
          'percentage', case
            when coalesce((select sum(max_marks) from paper_rows where counted), 0) = 0 then null
            else round(100.0 * coalesce((select sum(effective_marks) from paper_rows where counted), 0)
              / (select sum(max_marks) from paper_rows where counted), 2)
          end,
          'history', coalesce((select jsonb_agg(to_jsonb(ea) order by ea.start_date, ea.exam_id) from exam_agg ea), '[]'::jsonb),
          'by_subject', coalesce((
            select jsonb_agg(jsonb_build_object(
              'subject_id', subject_id,
              'subject_code', subject_code,
              'subject_name', subject_name,
              'papers', paper_count,
              'obtained_marks', obtained_marks,
              'max_marks', max_marks,
              'percentage', case when max_marks = 0 then null else round(100.0 * obtained_marks / max_marks, 2) end
            ) order by subject_name nulls last)
            from (
              select
                subject_id, subject_code, subject_name,
                count(*) as paper_count,
                coalesce(sum(effective_marks) filter (where counted), 0) as obtained_marks,
                coalesce(sum(max_marks) filter (where counted), 0) as max_marks
              from paper_rows
              group by subject_id, subject_code, subject_name
            ) ps
          ), '[]'::jsonb)
        )
      )
    )
    order by se.admission_date, se.enrollment_code
  ), '[]'::jsonb)
  into v_enrollments
  from scoped_enrollments se;

  return jsonb_build_object(
    'student', jsonb_build_object(
      'id', v_student.id,
      'student_code', v_student.student_code,
      'first_name', v_student.first_name,
      'last_name', v_student.last_name,
      'status', v_student.status
    ),
    'enrollments', v_enrollments
  );
end;
$$;

revoke all on function public.get_student_academic_performance(uuid, uuid, uuid, uuid, uuid, date, date) from public, anon;
grant execute on function public.get_student_academic_performance(uuid, uuid, uuid, uuid, uuid, date, date) to authenticated;

-- 2. Batch Academic Performance (aggregates over full dataset; paginated student breakdown).
create or replace function public.get_batch_academic_performance(
  p_institute_id uuid,
  p_batch_id uuid,
  p_exam_id uuid default null,
  p_subject_id uuid default null,
  p_from_date date default null,
  p_to_date date default null,
  p_limit integer default 50,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_batch public.academic_batches%rowtype;
  v_course public.academic_courses%rowtype;
  v_professor uuid;
  v_tz text;
  v_result jsonb;
begin
  perform private.assert_academic_reporting_access(p_institute_id);
  if p_limit < 1 or p_limit > 100 or p_offset < 0 then
    raise exception 'PAGINATION_INVALID' using errcode = '22023';
  end if;
  if p_from_date is not null and p_to_date is not null and p_to_date < p_from_date then
    raise exception 'INVALID_DATE_RANGE' using errcode = '22023';
  end if;

  select * into v_batch
  from public.academic_batches b
  where b.institute_id = p_institute_id and b.id = p_batch_id;
  if not found then
    raise exception 'BATCH_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_batch.branch_id not in (select private.authorized_branch_ids(p_institute_id)) then
    raise exception 'BRANCH_ACCESS_DENIED' using errcode = '42501';
  end if;

  v_professor := private.restricted_academic_professor_id(p_institute_id);
  if not private.professor_teaches_batch(p_institute_id, v_professor, p_batch_id, p_from_date, p_to_date) then
    raise exception 'PROFESSOR_BATCH_SCOPE_DENIED' using errcode = '42501';
  end if;

  select * into v_course from public.academic_courses c where c.institute_id = p_institute_id and c.id = v_batch.course_id;
  select i.timezone into v_tz from public.institutes i where i.id = p_institute_id;

  with eligible_enrollments as (
    select distinct
      e.id as enrollment_id, e.enrollment_code, e.status as enrollment_status,
      st.id as student_id, st.student_code, st.first_name, st.last_name
    from public.student_batch_assignments ba
    join public.student_enrollments e on e.institute_id = ba.institute_id and e.id = ba.enrollment_id
    join public.students st on st.institute_id = e.institute_id and st.id = e.student_id
    where ba.institute_id = p_institute_id
      and ba.batch_id = p_batch_id
      and (p_to_date is null or ba.start_date <= p_to_date)
      and (p_from_date is null or ba.end_date is null or ba.end_date >= p_from_date)
  ), daily_agg as (
    select
      count(distinct s.id) as sessions,
      count(a.id) filter (where a.status = 'present') as present,
      count(a.id) filter (where a.status = 'late') as late,
      count(a.id) filter (where a.status = 'absent') as absent,
      count(a.id) filter (where a.status = 'excused') as excused
    from public.academic_attendance_sessions s
    left join public.academic_student_attendance a on a.institute_id = s.institute_id and a.attendance_session_id = s.id
    where s.institute_id = p_institute_id
      and s.batch_id = p_batch_id
      and s.attendance_type = 'daily'
      and s.status = 'finalized'
      and (p_from_date is null or s.attendance_date >= p_from_date)
      and (p_to_date is null or s.attendance_date <= p_to_date)
  ), lecture_agg as (
    select
      count(distinct s.id) as sessions,
      count(a.id) filter (where a.status = 'present') as present,
      count(a.id) filter (where a.status = 'late') as late,
      count(a.id) filter (where a.status = 'absent') as absent,
      count(a.id) filter (where a.status = 'excused') as excused
    from public.academic_attendance_sessions s
    join public.academic_lectures l on l.institute_id = s.institute_id and l.id = s.lecture_id
    left join public.academic_student_attendance a on a.institute_id = s.institute_id and a.attendance_session_id = s.id
    where s.institute_id = p_institute_id
      and s.batch_id = p_batch_id
      and s.attendance_type = 'lecture'
      and s.status = 'finalized'
      and (p_subject_id is null or l.subject_id = p_subject_id)
      and (p_from_date is null or s.attendance_date >= p_from_date)
      and (p_to_date is null or s.attendance_date <= p_to_date)
  ), batch_asg_pairs as (
    select distinct
      a.id as assignment_id, a.subject_id, a.max_marks, a.due_at,
      ba.enrollment_id,
      sub.id as submission_id, sub.status as submission_status,
      sub.submitted_at, sub.marks_obtained
    from public.academic_assignments a
    join public.academic_assignment_targets t on t.institute_id = a.institute_id and t.assignment_id = a.id and t.batch_id = p_batch_id
    join public.student_batch_assignments ba
      on ba.institute_id = t.institute_id and ba.batch_id = t.batch_id
      and ba.start_date <= (a.published_at at time zone v_tz)::date
      and (ba.end_date is null or ba.end_date >= (a.published_at at time zone v_tz)::date)
    left join public.academic_student_assignment_submissions sub
      on sub.institute_id = a.institute_id and sub.assignment_id = a.id and sub.enrollment_id = ba.enrollment_id
    where a.institute_id = p_institute_id
      and a.status in ('published', 'closed')
      and (p_subject_id is null or a.subject_id = p_subject_id)
      and (p_from_date is null or (a.published_at at time zone v_tz)::date >= p_from_date)
      and (p_to_date is null or (a.published_at at time zone v_tz)::date <= p_to_date)
  ), exam_paper_rows as (
    select
      e.id as exam_id, s.id as exam_subject_id, s.subject_id, s.max_marks, s.passing_marks,
      r.enrollment_id, r.attendance_status, r.marks_obtained,
      r.attendance_status in ('present', 'absent') as counted,
      case when r.attendance_status = 'absent' then 0::numeric else r.marks_obtained end as effective_marks,
      case
        when r.attendance_status = 'absent' then 'failed'
        when r.attendance_status = 'excused' then 'excused'
        when r.attendance_status = 'present' and s.passing_marks is not null and r.marks_obtained < s.passing_marks then 'failed'
        when r.attendance_status = 'present' and s.passing_marks is not null then 'passed'
        else 'scored'
      end as outcome
    from public.academic_student_exam_results r
    join public.student_batch_assignments ba on ba.institute_id = r.institute_id and ba.id = r.batch_assignment_id
    join public.academic_exam_subjects s on s.institute_id = r.institute_id and s.id = r.exam_subject_id
    join public.academic_exams e on e.institute_id = s.institute_id and e.id = s.exam_id
    where r.institute_id = p_institute_id
      and ba.batch_id = p_batch_id
      and e.status = 'completed'
      and e.results_published_at is not null
      and (p_exam_id is null or e.id = p_exam_id)
      and (p_subject_id is null or s.subject_id = p_subject_id)
      and (p_from_date is null or e.end_date >= p_from_date)
      and (p_to_date is null or e.start_date <= p_to_date)
  ), exam_enrollment_outcomes as (
    select
      exam_id, enrollment_id,
      coalesce(sum(effective_marks) filter (where counted), 0) as obtained_marks,
      coalesce(sum(max_marks) filter (where counted), 0) as max_marks,
      case
        when count(*) filter (where outcome = 'failed') > 0 then 'failed'
        when coalesce(sum(max_marks) filter (where counted), 0) = 0 then 'excused'
        else 'passed'
      end as result_status
    from exam_paper_rows
    group by exam_id, enrollment_id
  ), paged_students as (
    select *
    from eligible_enrollments
    order by last_name nulls last, first_name, enrollment_code
    limit p_limit offset p_offset
  )
  select jsonb_build_object(
    'batch', jsonb_build_object(
      'id', v_batch.id, 'code', v_batch.code, 'name', v_batch.name,
      'status', v_batch.status, 'branch_id', v_batch.branch_id,
      'course_id', v_course.id, 'course_code', v_course.code, 'course_name', v_course.name
    ),
    'eligible_student_count', (select count(*) from eligible_enrollments),
    'daily_attendance', (
      select jsonb_build_object(
        'sessions', sessions, 'present', present, 'late', late, 'absent', absent, 'excused', excused,
        'attended', present + late, 'eligible_marks', present + late + absent,
        'attendance_percentage', case when (present + late + absent) = 0 then null else round(100.0 * (present + late) / (present + late + absent), 2) end
      ) from daily_agg
    ),
    'lecture_attendance', (
      select jsonb_build_object(
        'sessions', sessions, 'present', present, 'late', late, 'absent', absent, 'excused', excused,
        'attended', present + late, 'eligible_marks', present + late + absent,
        'attendance_percentage', case when (present + late + absent) = 0 then null else round(100.0 * (present + late) / (present + late + absent), 2) end
      ) from lecture_agg
    ),
    'assignments', (
      select jsonb_build_object(
        'eligible_pairs', count(*),
        'submitted', count(*) filter (where submission_id is not null),
        'pending', count(*) filter (where submission_id is null and (due_at is null or due_at >= now())),
        'overdue', count(*) filter (where submission_id is null and due_at is not null and due_at < now()),
        'on_time', count(*) filter (where submission_id is not null and (due_at is null or submitted_at <= due_at)),
        'late', count(*) filter (where submission_id is not null and due_at is not null and submitted_at > due_at),
        'completion_percentage', case when count(*) = 0 then null else round(100.0 * count(*) filter (where submission_id is not null) / count(*), 2) end,
        'evaluated', count(*) filter (where submission_status = 'evaluated'),
        'pending_evaluations', count(*) filter (where submission_status = 'submitted'),
        'awarded_marks', coalesce(sum(marks_obtained) filter (where submission_status = 'evaluated' and max_marks is not null), 0),
        'max_marks', coalesce(sum(max_marks) filter (where submission_status = 'evaluated' and max_marks is not null), 0),
        'grading_percentage', case
          when coalesce(sum(max_marks) filter (where submission_status = 'evaluated' and max_marks is not null), 0) = 0 then null
          else round(100.0 * coalesce(sum(marks_obtained) filter (where submission_status = 'evaluated' and max_marks is not null), 0)
            / sum(max_marks) filter (where submission_status = 'evaluated' and max_marks is not null), 2)
        end
      ) from batch_asg_pairs
    ),
    'examinations', (
      select jsonb_build_object(
        'published_exams', count(distinct exam_id),
        'participation_count', count(*),
        'result_distribution', jsonb_build_object(
          'passed', count(*) filter (where result_status = 'passed'),
          'failed', count(*) filter (where result_status = 'failed'),
          'excused', count(*) filter (where result_status = 'excused')
        ),
        'total_obtained_marks', coalesce((select sum(effective_marks) from exam_paper_rows where counted), 0),
        'total_max_marks', coalesce((select sum(max_marks) from exam_paper_rows where counted), 0),
        'percentage', case
          when coalesce((select sum(max_marks) from exam_paper_rows where counted), 0) = 0 then null
          else round(100.0 * coalesce((select sum(effective_marks) from exam_paper_rows where counted), 0)
            / (select sum(max_marks) from exam_paper_rows where counted), 2)
        end
      ) from exam_enrollment_outcomes
    ),
    'students', coalesce((
      select jsonb_agg(jsonb_build_object(
        'student_id', ps.student_id,
        'student_code', ps.student_code,
        'first_name', ps.first_name,
        'last_name', ps.last_name,
        'enrollment_id', ps.enrollment_id,
        'enrollment_code', ps.enrollment_code,
        'enrollment_status', ps.enrollment_status,
        'daily_attendance_percentage', (
          select case when count(a.id) filter (where a.status in ('present', 'late', 'absent')) = 0 then null
            else round(100.0 * count(a.id) filter (where a.status in ('present', 'late')) / count(a.id) filter (where a.status in ('present', 'late', 'absent')), 2) end
          from public.academic_student_attendance a
          join public.academic_attendance_sessions s on s.institute_id = a.institute_id and s.id = a.attendance_session_id
          join public.student_batch_assignments ba on ba.institute_id = a.institute_id and ba.id = a.batch_assignment_id
          where a.institute_id = p_institute_id and ba.enrollment_id = ps.enrollment_id and s.batch_id = p_batch_id
            and s.attendance_type = 'daily' and s.status = 'finalized'
            and (p_from_date is null or s.attendance_date >= p_from_date)
            and (p_to_date is null or s.attendance_date <= p_to_date)
        ),
        'lecture_attendance_percentage', (
          select case when count(a.id) filter (where a.status in ('present', 'late', 'absent')) = 0 then null
            else round(100.0 * count(a.id) filter (where a.status in ('present', 'late')) / count(a.id) filter (where a.status in ('present', 'late', 'absent')), 2) end
          from public.academic_student_attendance a
          join public.academic_attendance_sessions s on s.institute_id = a.institute_id and s.id = a.attendance_session_id
          join public.academic_lectures l on l.institute_id = s.institute_id and l.id = s.lecture_id
          join public.student_batch_assignments ba on ba.institute_id = a.institute_id and ba.id = a.batch_assignment_id
          where a.institute_id = p_institute_id and ba.enrollment_id = ps.enrollment_id and s.batch_id = p_batch_id
            and s.attendance_type = 'lecture' and s.status = 'finalized'
            and (p_subject_id is null or l.subject_id = p_subject_id)
            and (p_from_date is null or s.attendance_date >= p_from_date)
            and (p_to_date is null or s.attendance_date <= p_to_date)
        ),
        'assignment_completion_percentage', (
          select case when count(*) = 0 then null else round(100.0 * count(*) filter (where submission_id is not null) / count(*), 2) end
          from batch_asg_pairs where enrollment_id = ps.enrollment_id
        ),
        'exam_percentage', (
          select case when coalesce(sum(max_marks) filter (where counted), 0) = 0 then null
            else round(100.0 * coalesce(sum(effective_marks) filter (where counted), 0) / sum(max_marks) filter (where counted), 2) end
          from exam_paper_rows where enrollment_id = ps.enrollment_id
        )
      ) order by ps.last_name nulls last, ps.first_name, ps.enrollment_code)
      from paged_students ps
    ), '[]'::jsonb),
    'pagination', jsonb_build_object(
      'total', (select count(*) from eligible_enrollments),
      'limit', p_limit,
      'offset', p_offset
    )
  ) into v_result;

  return v_result;
end;
$$;

revoke all on function public.get_batch_academic_performance(uuid, uuid, uuid, uuid, date, date, integer, integer) from public, anon;
grant execute on function public.get_batch_academic_performance(uuid, uuid, uuid, uuid, date, date, integer, integer) to authenticated;

-- 3. Course Academic Performance (batch breakdown + weighted aggregates; never mixes courses).
create or replace function public.get_course_academic_performance(
  p_institute_id uuid,
  p_course_id uuid,
  p_subject_id uuid default null,
  p_from_date date default null,
  p_to_date date default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_course public.academic_courses%rowtype;
  v_professor uuid;
  v_tz text;
  v_result jsonb;
begin
  perform private.assert_academic_reporting_access(p_institute_id);
  if p_from_date is not null and p_to_date is not null and p_to_date < p_from_date then
    raise exception 'INVALID_DATE_RANGE' using errcode = '22023';
  end if;

  select * into v_course from public.academic_courses c where c.institute_id = p_institute_id and c.id = p_course_id;
  if not found then
    raise exception 'COURSE_NOT_FOUND' using errcode = 'P0002';
  end if;

  select i.timezone into v_tz from public.institutes i where i.id = p_institute_id;
  v_professor := private.restricted_academic_professor_id(p_institute_id);

  with scoped_batches as (
    select b.id, b.code, b.name, b.status, b.branch_id
    from public.academic_batches b
    where b.institute_id = p_institute_id
      and b.course_id = p_course_id
      and b.branch_id in (select private.authorized_branch_ids(p_institute_id))
      and private.professor_teaches_batch(p_institute_id, v_professor, b.id, p_from_date, p_to_date)
  ), daily_agg as (
    select
      count(distinct s.id) as sessions,
      count(a.id) filter (where a.status = 'present') as present,
      count(a.id) filter (where a.status = 'late') as late,
      count(a.id) filter (where a.status = 'absent') as absent,
      count(a.id) filter (where a.status = 'excused') as excused
    from public.academic_attendance_sessions s
    join scoped_batches sb on sb.id = s.batch_id
    left join public.academic_student_attendance a on a.institute_id = s.institute_id and a.attendance_session_id = s.id
    where s.institute_id = p_institute_id
      and s.attendance_type = 'daily' and s.status = 'finalized'
      and (p_from_date is null or s.attendance_date >= p_from_date)
      and (p_to_date is null or s.attendance_date <= p_to_date)
  ), lecture_agg as (
    select
      count(distinct s.id) as sessions,
      count(a.id) filter (where a.status = 'present') as present,
      count(a.id) filter (where a.status = 'late') as late,
      count(a.id) filter (where a.status = 'absent') as absent,
      count(a.id) filter (where a.status = 'excused') as excused
    from public.academic_attendance_sessions s
    join scoped_batches sb on sb.id = s.batch_id
    join public.academic_lectures l on l.institute_id = s.institute_id and l.id = s.lecture_id
    left join public.academic_student_attendance a on a.institute_id = s.institute_id and a.attendance_session_id = s.id
    where s.institute_id = p_institute_id
      and s.attendance_type = 'lecture' and s.status = 'finalized'
      and (p_subject_id is null or l.subject_id = p_subject_id)
      and (p_from_date is null or s.attendance_date >= p_from_date)
      and (p_to_date is null or s.attendance_date <= p_to_date)
  ), exam_rows as (
    select
      e.id as exam_id, s.subject_id, s.max_marks,
      r.enrollment_id, r.attendance_status,
      r.attendance_status in ('present', 'absent') as counted,
      case when r.attendance_status = 'absent' then 0::numeric else r.marks_obtained end as effective_marks
    from public.academic_student_exam_results r
    join public.student_batch_assignments ba on ba.institute_id = r.institute_id and ba.id = r.batch_assignment_id
    join scoped_batches sb on sb.id = ba.batch_id
    join public.academic_exam_subjects s on s.institute_id = r.institute_id and s.id = r.exam_subject_id
    join public.academic_exams e on e.institute_id = s.institute_id and e.id = s.exam_id
    where r.institute_id = p_institute_id
      and e.status = 'completed'
      and e.results_published_at is not null
      and (p_subject_id is null or s.subject_id = p_subject_id)
      and (p_from_date is null or e.end_date >= p_from_date)
      and (p_to_date is null or e.start_date <= p_to_date)
  )
  select jsonb_build_object(
    'course', jsonb_build_object('id', v_course.id, 'code', v_course.code, 'name', v_course.name, 'status', v_course.status),
    'participating_batch_count', (select count(*) from scoped_batches),
    'eligible_student_count', (
      select count(distinct ba.enrollment_id)
      from public.student_batch_assignments ba
      join scoped_batches sb on sb.id = ba.batch_id
      where ba.institute_id = p_institute_id
        and (p_to_date is null or ba.start_date <= p_to_date)
        and (p_from_date is null or ba.end_date is null or ba.end_date >= p_from_date)
    ),
    'daily_attendance', (
      select jsonb_build_object(
        'sessions', sessions, 'present', present, 'late', late, 'absent', absent, 'excused', excused,
        'attended', present + late, 'eligible_marks', present + late + absent,
        'attendance_percentage', case when (present + late + absent) = 0 then null else round(100.0 * (present + late) / (present + late + absent), 2) end
      ) from daily_agg
    ),
    'lecture_attendance', (
      select jsonb_build_object(
        'sessions', sessions, 'present', present, 'late', late, 'absent', absent, 'excused', excused,
        'attended', present + late, 'eligible_marks', present + late + absent,
        'attendance_percentage', case when (present + late + absent) = 0 then null else round(100.0 * (present + late) / (present + late + absent), 2) end
      ) from lecture_agg
    ),
    'examinations', jsonb_build_object(
      'published_exams', (select count(distinct exam_id) from exam_rows),
      'total_obtained_marks', coalesce((select sum(effective_marks) from exam_rows where counted), 0),
      'total_max_marks', coalesce((select sum(max_marks) from exam_rows where counted), 0),
      'percentage', case
        when coalesce((select sum(max_marks) from exam_rows where counted), 0) = 0 then null
        else round(100.0 * coalesce((select sum(effective_marks) from exam_rows where counted), 0)
          / (select sum(max_marks) from exam_rows where counted), 2)
      end
    ),
    'batches', coalesce((
      select jsonb_agg(jsonb_build_object(
        'batch_id', sb.id, 'code', sb.code, 'name', sb.name, 'status', sb.status, 'branch_id', sb.branch_id
      ) order by sb.name, sb.id) from scoped_batches sb
    ), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$$;

revoke all on function public.get_course_academic_performance(uuid, uuid, uuid, date, date) from public, anon;
grant execute on function public.get_course_academic_performance(uuid, uuid, uuid, date, date) to authenticated;

-- 4. Subject Academic Performance (grouped strictly by course so unrelated courses never mix).
create or replace function public.get_subject_academic_performance(
  p_institute_id uuid,
  p_subject_id uuid,
  p_course_id uuid default null,
  p_batch_id uuid default null,
  p_from_date date default null,
  p_to_date date default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_subject public.academic_subjects%rowtype;
  v_professor uuid;
  v_tz text;
  v_courses jsonb;
begin
  perform private.assert_academic_reporting_access(p_institute_id);
  if p_from_date is not null and p_to_date is not null and p_to_date < p_from_date then
    raise exception 'INVALID_DATE_RANGE' using errcode = '22023';
  end if;

  select * into v_subject from public.academic_subjects s where s.institute_id = p_institute_id and s.id = p_subject_id;
  if not found then
    raise exception 'SUBJECT_NOT_FOUND' using errcode = 'P0002';
  end if;

  select i.timezone into v_tz from public.institutes i where i.id = p_institute_id;
  v_professor := private.restricted_academic_professor_id(p_institute_id);

  with scoped_courses as (
    select c.id, c.code, c.name
    from public.academic_course_subjects cs
    join public.academic_courses c on c.institute_id = cs.institute_id and c.id = cs.course_id
    where cs.institute_id = p_institute_id
      and cs.subject_id = p_subject_id
      and (p_course_id is null or c.id = p_course_id)
    order by c.name, c.id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'course', jsonb_build_object('id', sc.id, 'code', sc.code, 'name', sc.name),
    'lecture_attendance', (
      select jsonb_build_object(
        'sessions', count(distinct s.id),
        'present', count(a.id) filter (where a.status = 'present'),
        'late', count(a.id) filter (where a.status = 'late'),
        'absent', count(a.id) filter (where a.status = 'absent'),
        'excused', count(a.id) filter (where a.status = 'excused'),
        'attended', count(a.id) filter (where a.status in ('present', 'late')),
        'eligible_marks', count(a.id) filter (where a.status in ('present', 'late', 'absent')),
        'attendance_percentage', case
          when count(a.id) filter (where a.status in ('present', 'late', 'absent')) = 0 then null
          else round(100.0 * count(a.id) filter (where a.status in ('present', 'late')) / count(a.id) filter (where a.status in ('present', 'late', 'absent')), 2)
        end
      )
      from public.academic_attendance_sessions s
      join public.academic_lectures l on l.institute_id = s.institute_id and l.id = s.lecture_id
      join public.academic_batches b on b.institute_id = s.institute_id and b.id = s.batch_id
      left join public.academic_student_attendance a on a.institute_id = s.institute_id and a.attendance_session_id = s.id
      where s.institute_id = p_institute_id
        and b.course_id = sc.id
        and l.subject_id = p_subject_id
        and s.attendance_type = 'lecture' and s.status = 'finalized'
        and (p_batch_id is null or s.batch_id = p_batch_id)
        and (p_from_date is null or s.attendance_date >= p_from_date)
        and (p_to_date is null or s.attendance_date <= p_to_date)
        and b.branch_id in (select private.authorized_branch_ids(p_institute_id))
        and private.professor_teaches_batch(p_institute_id, v_professor, s.batch_id, p_from_date, p_to_date)
    ),
    'examinations', (
      with rows as (
        select
          e.id as exam_id, s.max_marks,
          r.attendance_status in ('present', 'absent') as counted,
          case when r.attendance_status = 'absent' then 0::numeric else r.marks_obtained end as effective_marks
        from public.academic_student_exam_results r
        join public.student_batch_assignments ba on ba.institute_id = r.institute_id and ba.id = r.batch_assignment_id
        join public.academic_batches b on b.institute_id = ba.institute_id and b.id = ba.batch_id
        join public.academic_exam_subjects s on s.institute_id = r.institute_id and s.id = r.exam_subject_id
        join public.academic_exams e on e.institute_id = s.institute_id and e.id = s.exam_id
        where r.institute_id = p_institute_id
          and b.course_id = sc.id
          and s.subject_id = p_subject_id
          and e.status = 'completed' and e.results_published_at is not null
          and (p_batch_id is null or b.id = p_batch_id)
          and (p_from_date is null or e.end_date >= p_from_date)
          and (p_to_date is null or e.start_date <= p_to_date)
          and b.branch_id in (select private.authorized_branch_ids(p_institute_id))
          and private.professor_teaches_batch(p_institute_id, v_professor, b.id, p_from_date, p_to_date)
      )
      select jsonb_build_object(
        'published_exams', count(distinct exam_id),
        'total_obtained_marks', coalesce(sum(effective_marks) filter (where counted), 0),
        'total_max_marks', coalesce(sum(max_marks) filter (where counted), 0),
        'percentage', case
          when coalesce(sum(max_marks) filter (where counted), 0) = 0 then null
          else round(100.0 * coalesce(sum(effective_marks) filter (where counted), 0) / sum(max_marks) filter (where counted), 2)
        end
      ) from rows
    )
  ) order by sc.name, sc.id), '[]'::jsonb)
  into v_courses
  from scoped_courses sc;

  return jsonb_build_object(
    'subject', jsonb_build_object('id', v_subject.id, 'code', v_subject.code, 'name', v_subject.name, 'status', v_subject.status),
    'by_course', v_courses
  );
end;
$$;

revoke all on function public.get_subject_academic_performance(uuid, uuid, uuid, uuid, date, date) from public, anon;
grant execute on function public.get_subject_academic_performance(uuid, uuid, uuid, uuid, date, date) to authenticated;

-- 5. Institute & Branch Academic Overview (no financial data).
create or replace function public.get_institute_academic_overview(
  p_institute_id uuid,
  p_branch_id uuid default null,
  p_from_date date default null,
  p_to_date date default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_professor uuid;
  v_tz text;
  v_result jsonb;
begin
  perform private.assert_academic_reporting_access(p_institute_id);
  if p_from_date is not null and p_to_date is not null and p_to_date < p_from_date then
    raise exception 'INVALID_DATE_RANGE' using errcode = '22023';
  end if;
  if p_branch_id is not null and p_branch_id not in (select private.authorized_branch_ids(p_institute_id)) then
    raise exception 'BRANCH_ACCESS_DENIED' using errcode = '42501';
  end if;

  select i.timezone into v_tz from public.institutes i where i.id = p_institute_id;
  v_professor := private.restricted_academic_professor_id(p_institute_id);

  with scoped_batches as (
    select b.id, b.course_id, b.status, b.branch_id
    from public.academic_batches b
    where b.institute_id = p_institute_id
      and b.branch_id in (select private.authorized_branch_ids(p_institute_id))
      and (p_branch_id is null or b.branch_id = p_branch_id)
      and private.professor_teaches_batch(p_institute_id, v_professor, b.id, p_from_date, p_to_date)
  ), scoped_exams as (
    select distinct e.id, e.status, e.results_published_at
    from public.academic_exams e
    where e.institute_id = p_institute_id
      and (p_from_date is null or e.end_date >= p_from_date)
      and (p_to_date is null or e.start_date <= p_to_date)
      and not exists (
        select 1 from public.academic_exam_batches eb
        join public.academic_batches b on b.institute_id = eb.institute_id and b.id = eb.batch_id
        where eb.institute_id = e.institute_id and eb.exam_id = e.id
          and (
            b.branch_id not in (select private.authorized_branch_ids(p_institute_id))
            or (p_branch_id is not null and b.branch_id <> p_branch_id)
            or not private.professor_teaches_batch(p_institute_id, v_professor, b.id, p_from_date, p_to_date)
          )
      )
      and (
        p_branch_id is null or exists (
          select 1 from public.academic_exam_batches eb where eb.institute_id = e.institute_id and eb.exam_id = e.id
        )
      )
  )
  select jsonb_build_object(
    'branch_id', p_branch_id,
    'active_courses', (
      select count(distinct c.id)
      from public.academic_courses c
      where c.institute_id = p_institute_id
        and c.status = 'active'
        and (
          p_branch_id is null
          or c.branch_availability_type = 'all'
          or exists (
            select 1 from public.academic_course_branches cb
            where cb.institute_id = c.institute_id and cb.course_id = c.id and cb.branch_id = p_branch_id
          )
        )
    ),
    'active_batches', (select count(*) from scoped_batches where status = 'active'),
    'eligible_students', (
      select count(distinct e.id)
      from public.student_enrollments e
      where e.institute_id = p_institute_id
        and e.status in ('active', 'on_hold')
        and e.branch_id in (select private.authorized_branch_ids(p_institute_id))
        and (p_branch_id is null or e.branch_id = p_branch_id)
        and (
          v_professor is null
          or exists (
            select 1 from public.student_batch_assignments ba
            join scoped_batches sb on sb.id = ba.batch_id
            where ba.institute_id = e.institute_id and ba.enrollment_id = e.id
          )
        )
    ),
    'lectures', (
      select jsonb_build_object(
        'scheduled', count(*) filter (where l.status = 'scheduled'),
        'in_progress', count(*) filter (where l.status = 'in_progress'),
        'completed', count(*) filter (where l.status = 'completed'),
        'cancelled', count(*) filter (where l.status = 'cancelled')
      )
      from public.academic_lectures l
      join scoped_batches sb on sb.id = l.batch_id
      where l.institute_id = p_institute_id
        and (p_from_date is null or (l.starts_at at time zone v_tz)::date >= p_from_date)
        and (p_to_date is null or (l.starts_at at time zone v_tz)::date <= p_to_date)
    ),
    'daily_attendance', (
      select jsonb_build_object(
        'sessions', count(distinct s.id),
        'present', count(a.id) filter (where a.status = 'present'),
        'late', count(a.id) filter (where a.status = 'late'),
        'absent', count(a.id) filter (where a.status = 'absent'),
        'excused', count(a.id) filter (where a.status = 'excused'),
        'attended', count(a.id) filter (where a.status in ('present', 'late')),
        'eligible_marks', count(a.id) filter (where a.status in ('present', 'late', 'absent')),
        'attendance_percentage', case
          when count(a.id) filter (where a.status in ('present', 'late', 'absent')) = 0 then null
          else round(100.0 * count(a.id) filter (where a.status in ('present', 'late')) / count(a.id) filter (where a.status in ('present', 'late', 'absent')), 2)
        end
      )
      from public.academic_attendance_sessions s
      join scoped_batches sb on sb.id = s.batch_id
      left join public.academic_student_attendance a on a.institute_id = s.institute_id and a.attendance_session_id = s.id
      where s.institute_id = p_institute_id and s.attendance_type = 'daily' and s.status = 'finalized'
        and (p_from_date is null or s.attendance_date >= p_from_date)
        and (p_to_date is null or s.attendance_date <= p_to_date)
    ),
    'lecture_attendance', (
      select jsonb_build_object(
        'sessions', count(distinct s.id),
        'present', count(a.id) filter (where a.status = 'present'),
        'late', count(a.id) filter (where a.status = 'late'),
        'absent', count(a.id) filter (where a.status = 'absent'),
        'excused', count(a.id) filter (where a.status = 'excused'),
        'attended', count(a.id) filter (where a.status in ('present', 'late')),
        'eligible_marks', count(a.id) filter (where a.status in ('present', 'late', 'absent')),
        'attendance_percentage', case
          when count(a.id) filter (where a.status in ('present', 'late', 'absent')) = 0 then null
          else round(100.0 * count(a.id) filter (where a.status in ('present', 'late')) / count(a.id) filter (where a.status in ('present', 'late', 'absent')), 2)
        end
      )
      from public.academic_attendance_sessions s
      join scoped_batches sb on sb.id = s.batch_id
      left join public.academic_student_attendance a on a.institute_id = s.institute_id and a.attendance_session_id = s.id
      where s.institute_id = p_institute_id and s.attendance_type = 'lecture' and s.status = 'finalized'
        and (p_from_date is null or s.attendance_date >= p_from_date)
        and (p_to_date is null or s.attendance_date <= p_to_date)
    ),
    'assignments', (
      select jsonb_build_object(
        'published', count(distinct a.id) filter (where a.status = 'published'),
        'closed', count(distinct a.id) filter (where a.status = 'closed'),
        'pending_evaluations', count(distinct sub.id) filter (
          where sub.status = 'submitted'
            and exists (
              select 1 from public.student_enrollments se
              where se.institute_id = sub.institute_id
                and se.id = sub.enrollment_id
                and se.branch_id in (select private.authorized_branch_ids(p_institute_id))
                and (p_branch_id is null or se.branch_id = p_branch_id)
                and (
                  v_professor is null
                  or exists (
                    select 1 from public.student_batch_assignments ba
                    join scoped_batches sb2 on sb2.id = ba.batch_id
                    where ba.institute_id = se.institute_id and ba.enrollment_id = se.id
                  )
                )
            )
        )
      )
      from public.academic_assignments a
      left join public.academic_student_assignment_submissions sub on sub.institute_id = a.institute_id and sub.assignment_id = a.id
      where a.institute_id = p_institute_id
        and a.status in ('published', 'closed')
        and (p_from_date is null or (a.published_at at time zone v_tz)::date >= p_from_date)
        and (p_to_date is null or (a.published_at at time zone v_tz)::date <= p_to_date)
        and exists (
          select 1 from public.academic_assignment_targets t
          left join scoped_batches sb on sb.id = t.batch_id
          left join public.student_enrollments e on e.institute_id = t.institute_id and e.id = t.enrollment_id
          where t.institute_id = a.institute_id and t.assignment_id = a.id
            and (
              sb.id is not null
              or (
                v_professor is null
                and e.branch_id in (select private.authorized_branch_ids(p_institute_id))
                and (p_branch_id is null or e.branch_id = p_branch_id)
              )
            )
        )
    ),
    'examinations', (
      select jsonb_build_object(
        'draft', count(*) filter (where status = 'draft'),
        'scheduled', count(*) filter (where status = 'scheduled'),
        'in_progress', count(*) filter (where status = 'in_progress'),
        'completed', count(*) filter (where status = 'completed'),
        'cancelled', count(*) filter (where status = 'cancelled'),
        'published', count(*) filter (where status = 'completed' and results_published_at is not null)
      ) from scoped_exams
    )
  ) into v_result;

  return v_result;
end;
$$;

revoke all on function public.get_institute_academic_overview(uuid, uuid, date, date) from public, anon;
grant execute on function public.get_institute_academic_overview(uuid, uuid, date, date) to authenticated;

comment on function public.get_student_academic_performance(uuid, uuid, uuid, uuid, uuid, date, date) is
  'BE-13 consolidated student performance report, strictly separated per course enrollment with published exam results only.';
comment on function public.get_batch_academic_performance(uuid, uuid, uuid, uuid, date, date, integer, integer) is
  'BE-13 batch performance report with full-dataset weighted aggregates and paginated student breakdown.';
comment on function public.get_course_academic_performance(uuid, uuid, uuid, date, date) is
  'BE-13 course performance report with weighted aggregates across authorized participating batches.';
comment on function public.get_subject_academic_performance(uuid, uuid, uuid, uuid, date, date) is
  'BE-13 subject performance report grouped strictly per course.';
comment on function public.get_institute_academic_overview(uuid, uuid, date, date) is
  'BE-13 institute and branch academic overview without financial metrics.';
