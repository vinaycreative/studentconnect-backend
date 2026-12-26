-- Allow authenticated institute members with communication.providers.read to evaluate
-- sender_identities_institute_read RLS without exposing platform actor IDs.
grant select (institute_id, sender_identity_id, assigned_at)
  on public.communication_sender_assignments to authenticated;

create policy sender_assignments_institute_read on public.communication_sender_assignments
  for select to authenticated
  using (private.has_institute_permission(institute_id, 'communication.providers.read'));
