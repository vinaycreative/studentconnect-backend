-- BE-16 online examination configuration, immutable question snapshots, attempts, and answers.
-- Student auth tables were specified in the student lifecycle schema but were not yet migrated.

create table if not exists public.student_auth (
  id uuid primary key default gen_random_uuid(),
  login_code text not null unique,
  email text unique,
  phone text unique,
  password_hash text,
  status text not null default 'pending' check (status in ('pending','active','disabled')),
  last_login_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.student_auth_sessions (
  id uuid primary key default gen_random_uuid(),
  auth_id uuid not null references public.student_auth(id) on delete cascade,
  refresh_token_hash text not null unique,
  created_at timestamptz not null default now(),
  last_used_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  constraint chk_student_session_expiry check (expires_at > created_at)
);
create index if not exists idx_student_auth_sessions_auth_expiry on public.student_auth_sessions(auth_id, expires_at);

alter table public.students add column if not exists auth_id uuid references public.student_auth(id) on delete set null;
create unique index if not exists uq_students_auth_id on public.students(auth_id) where auth_id is not null;

alter table public.academic_exams
  add column if not exists delivery_mode text not null default 'offline',
  add column if not exists purpose text not null default 'official',
  add column if not exists availability_starts_at timestamptz,
  add column if not exists availability_ends_at timestamptz,
  add column if not exists duration_minutes integer,
  add column if not exists max_attempts integer not null default 1,
  add column if not exists shuffle_questions boolean not null default false,
  add column if not exists shuffle_options boolean not null default false,
  add column if not exists result_visibility text not null default 'after_publication',
  add column if not exists answer_visibility text not null default 'after_publication';
alter table public.academic_exams add constraint chk_academic_exams_delivery_mode check (delivery_mode in ('offline','online'));
alter table public.academic_exams add constraint chk_academic_exams_purpose check (purpose in ('official','competitive','practice'));
alter table public.academic_exams add constraint chk_academic_exams_availability check (
  (availability_starts_at is null and availability_ends_at is null)
  or (availability_starts_at is not null and availability_ends_at is not null and availability_ends_at > availability_starts_at)
);
alter table public.academic_exams add constraint chk_academic_exams_duration check (duration_minutes is null or duration_minutes > 0);
alter table public.academic_exams add constraint chk_academic_exams_attempts check (max_attempts >= 0);
alter table public.academic_exams add constraint chk_academic_exams_result_visibility check (result_visibility in ('immediate_score','after_closing','after_publication'));
alter table public.academic_exams add constraint chk_academic_exams_answer_visibility check (answer_visibility in ('after_submission','after_closing','after_publication','never'));

create table public.academic_questions (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null references public.institutes(id) on delete restrict,
  subject_id uuid not null,
  question_type text not null check (question_type in ('single_choice','multiple_choice')),
  content jsonb not null,
  options jsonb not null,
  correct_option_ids uuid[] not null,
  explanation jsonb,
  default_marks numeric(8,2) not null default 1,
  default_negative_marks numeric(8,2) not null default 0,
  status text not null default 'active' check (status in ('active','archived')),
  version integer not null default 1,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fk_academic_questions_subject foreign key(institute_id,subject_id) references public.academic_subjects(institute_id,id) on delete restrict,
  constraint fk_academic_questions_creator foreign key(institute_id,created_by) references public.institute_members(institute_id,id) on delete restrict,
  constraint uq_academic_questions_tenant_id unique(institute_id,id),
  constraint chk_academic_questions_marks check(default_marks > 0 and default_negative_marks >= 0),
  constraint chk_academic_questions_version check(version > 0),
  constraint chk_academic_questions_content check(jsonb_typeof(content) = 'object' and jsonb_typeof(options) = 'array' and cardinality(correct_option_ids) > 0)
);
create index idx_academic_questions_subject_status on public.academic_questions(institute_id,subject_id,status,id);

create table public.academic_exam_question_snapshots (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  exam_id uuid not null,
  exam_subject_id uuid not null,
  source_question_id uuid,
  question_order integer not null,
  question_type text not null check (question_type in ('single_choice','multiple_choice')),
  content jsonb not null,
  options jsonb not null,
  correct_option_ids uuid[] not null,
  explanation jsonb,
  marks numeric(8,2) not null,
  negative_marks numeric(8,2) not null default 0,
  created_at timestamptz not null default now(),
  constraint fk_exam_snapshot_exam foreign key(institute_id,exam_id) references public.academic_exams(institute_id,id) on delete restrict,
  constraint fk_exam_snapshot_paper foreign key(institute_id,exam_subject_id) references public.academic_exam_subjects(institute_id,id) on delete restrict,
  constraint fk_exam_snapshot_source foreign key(institute_id,source_question_id) references public.academic_questions(institute_id,id) on delete restrict,
  constraint uq_exam_snapshot_id unique(institute_id,id),
  constraint uq_exam_snapshot_order unique(exam_subject_id,question_order),
  constraint chk_exam_snapshot_order check(question_order >= 0),
  constraint chk_exam_snapshot_marks check(marks > 0 and negative_marks >= 0)
);
create index idx_exam_snapshot_exam_order on public.academic_exam_question_snapshots(institute_id,exam_id,exam_subject_id,question_order);

create table public.academic_exam_attempts (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null references public.institutes(id) on delete restrict,
  exam_id uuid not null,
  enrollment_id uuid not null,
  student_id uuid not null,
  batch_assignment_id uuid not null,
  attempt_number integer not null,
  status text not null default 'in_progress' check (status in ('in_progress','submitted','expired','evaluated','invalidated')),
  started_at timestamptz not null default now(),
  deadline_at timestamptz,
  submitted_at timestamptz,
  evaluated_at timestamptz,
  question_order uuid[] not null,
  option_order jsonb not null default '{}',
  total_questions integer,
  attempted_questions integer,
  correct_answers integer,
  incorrect_answers integer,
  unanswered_questions integer,
  maximum_marks numeric(10,2),
  positive_marks numeric(10,2),
  negative_marks numeric(10,2),
  obtained_marks numeric(10,2),
  percentage numeric(6,2),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fk_attempt_exam foreign key(institute_id,exam_id) references public.academic_exams(institute_id,id) on delete restrict,
  constraint fk_attempt_enrollment foreign key(institute_id,enrollment_id) references public.student_enrollments(institute_id,id) on delete restrict,
  constraint fk_attempt_student foreign key(institute_id,student_id) references public.students(institute_id,id) on delete restrict,
  constraint fk_attempt_assignment foreign key(institute_id,batch_assignment_id) references public.student_batch_assignments(institute_id,id) on delete restrict,
  constraint uq_attempt_tenant_id unique(institute_id,id),
  constraint uq_attempt_number unique(exam_id,enrollment_id,attempt_number),
  constraint chk_attempt_number check(attempt_number > 0),
  constraint chk_attempt_deadline check(deadline_at is null or deadline_at > started_at),
  constraint chk_attempt_evaluation_pair check((evaluated_at is null) = (obtained_marks is null))
);
create unique index uq_one_active_exam_attempt on public.academic_exam_attempts(exam_id,enrollment_id) where status='in_progress';
create index idx_exam_attempt_discovery on public.academic_exam_attempts(institute_id,exam_id,status,deadline_at);
create index idx_exam_attempt_student_history on public.academic_exam_attempts(institute_id,student_id,created_at desc);

create table public.academic_exam_attempt_answers (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  attempt_id uuid not null,
  question_snapshot_id uuid not null,
  selected_option_ids uuid[] not null default '{}',
  marked_for_review boolean not null default false,
  version integer not null default 1,
  saved_at timestamptz not null default now(),
  awarded_marks numeric(8,2),
  evaluation_status text check(evaluation_status in ('correct','incorrect','unanswered')),
  constraint fk_attempt_answer_attempt foreign key(institute_id,attempt_id) references public.academic_exam_attempts(institute_id,id) on delete restrict,
  constraint fk_attempt_answer_question foreign key(institute_id,question_snapshot_id) references public.academic_exam_question_snapshots(institute_id,id) on delete restrict,
  constraint uq_attempt_answer unique(attempt_id,question_snapshot_id),
  constraint chk_attempt_answer_version check(version > 0)
);
create index idx_attempt_answers_attempt on public.academic_exam_attempt_answers(institute_id,attempt_id);

alter table public.student_auth enable row level security;
alter table public.student_auth_sessions enable row level security;
alter table public.academic_questions enable row level security;
alter table public.academic_exam_question_snapshots enable row level security;
alter table public.academic_exam_attempts enable row level security;
alter table public.academic_exam_attempt_answers enable row level security;

revoke all on public.student_auth, public.student_auth_sessions from anon, authenticated;
revoke all on public.academic_questions, public.academic_exam_question_snapshots, public.academic_exam_attempts, public.academic_exam_attempt_answers from anon, authenticated;
grant select, insert, update on public.academic_questions to authenticated;
grant select on public.academic_exam_question_snapshots to authenticated;
grant select, insert, update on public.academic_exam_attempts, public.academic_exam_attempt_answers to authenticated;

create policy academic_questions_staff on public.academic_questions for all to authenticated
  using (private.has_institute_permission(institute_id,'academic.exams.manage'))
  with check (private.has_institute_permission(institute_id,'academic.exams.manage'));
create policy exam_snapshots_staff_read on public.academic_exam_question_snapshots for select to authenticated
  using (private.can_access_academic_exam(institute_id,exam_id));

-- Student RLS relies on the student actor's auth.uid() matching student_auth.id and validated profile linkage.
create policy exam_attempt_student_read on public.academic_exam_attempts for select to authenticated
  using (exists(select 1 from public.students s where s.institute_id=academic_exam_attempts.institute_id and s.id=academic_exam_attempts.student_id and s.auth_id=auth.uid()));
create policy exam_answer_student_read on public.academic_exam_attempt_answers for select to authenticated
  using (exists(select 1 from public.academic_exam_attempts a join public.students s on s.institute_id=a.institute_id and s.id=a.student_id where a.institute_id=academic_exam_attempt_answers.institute_id and a.id=academic_exam_attempt_answers.attempt_id and s.auth_id=auth.uid()));

