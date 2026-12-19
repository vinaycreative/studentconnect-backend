create or replace function private.cancel_exam_rewards_on_cancellation()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if old.status is distinct from new.status and new.status='cancelled' then
    update public.academic_exam_rewards set status='cancelled',cancelled_at=now(),cancelled_by=new.cancelled_by,
      cancellation_reason=coalesce(nullif(btrim(new.cancellation_reason),''),'Examination cancelled')
    where institute_id=new.institute_id and exam_id=new.id and status='published';
    update public.academic_exam_reward_awards set status='cancelled',updated_at=now(),cancellation_reason=coalesce(nullif(btrim(new.cancellation_reason),''),'Examination cancelled')
    where institute_id=new.institute_id and reward_id in(select id from public.academic_exam_rewards where institute_id=new.institute_id and exam_id=new.id and status='cancelled') and status in('pending','confirmed');
  end if;
  return new;
end $$;
revoke all on function private.cancel_exam_rewards_on_cancellation() from public,anon,authenticated;
create trigger trg_cancel_exam_rewards_on_exam_cancel
  after update of status on public.academic_exams
  for each row when(old.status is distinct from new.status and new.status='cancelled')
  execute function private.cancel_exam_rewards_on_cancellation();
