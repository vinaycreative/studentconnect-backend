-- BE-14: Final Milestone Integration Verification — least-privilege grant hardening.
-- Aligns earlier academic, attendance, and student ID card tables with BE-11/BE-12 table grants
-- (no anon access; authenticated SELECT-only; no TRUNCATE bypass) and revokes unnecessary
-- PUBLIC/authenticated EXECUTE on internal private.* SECURITY DEFINER helpers.

revoke all on table
  public.academic_assignment_targets,
  public.academic_assignments,
  public.academic_attendance_events,
  public.academic_attendance_sessions,
  public.academic_holidays,
  public.academic_lectures,
  public.academic_material_targets,
  public.academic_materials,
  public.academic_student_assignment_submissions,
  public.academic_student_attendance,
  public.academic_timetables,
  public.institute_attendance_visit_events,
  public.institute_attendance_visits,
  public.student_id_cards
from anon;

revoke insert, update, delete, truncate, references, trigger on table
  public.academic_assignment_targets,
  public.academic_assignments,
  public.academic_attendance_events,
  public.academic_attendance_sessions,
  public.academic_holidays,
  public.academic_lectures,
  public.academic_material_targets,
  public.academic_materials,
  public.academic_student_assignment_submissions,
  public.academic_student_attendance,
  public.academic_timetables,
  public.institute_attendance_visit_events,
  public.institute_attendance_visits,
  public.student_id_cards
from authenticated;

revoke execute on function private.allocate_student_fee_payment(uuid, uuid, uuid) from public, anon, authenticated;
revoke execute on function private.issue_student_fee_receipt(uuid, uuid, uuid) from public, anon, authenticated;
revoke execute on function private.rebuild_student_fee_schedule(uuid, uuid, jsonb, uuid, text) from public, anon, authenticated;
revoke execute on function private.grant_expense_role_permissions() from public, anon, authenticated;
revoke execute on function private.grant_student_batch_role_permissions() from public, anon, authenticated;
revoke execute on function private.grant_student_fee_role_permissions() from public, anon, authenticated;
revoke execute on function private.assert_academic_attendance_access(uuid, uuid, text, boolean) from public, anon, authenticated;
revoke execute on function private.professor_can_grade_exam_paper(uuid, uuid, uuid) from public, anon, authenticated;
