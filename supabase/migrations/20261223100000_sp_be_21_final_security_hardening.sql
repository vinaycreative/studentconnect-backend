-- Keep service-only student account routines safe from search_path resolution.
alter function public.service_activate_student_profile(uuid, uuid, text, text, timestamptz, uuid)
  set search_path = '';
alter function public.service_consume_student_password_reset(text, text)
  set search_path = '';
alter function public.service_change_student_password(uuid, text, uuid)
  set search_path = '';

-- Correct the trigger binding on databases where the earlier order-fix
-- migration was already applied before its table target was corrected.
drop trigger if exists trg_sp_be19_ranking_notification on public.academic_exam_ranking_entries;
create trigger trg_sp_be19_ranking_notification
  after insert on public.academic_exam_ranking_entries
  for each row execute function private.emit_ranking_student_notification();
