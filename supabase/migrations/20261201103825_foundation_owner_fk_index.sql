-- Migration 6: Covering index for composite fk_institutes_owner_member
create index if not exists idx_institutes_id_owner_member_id
  on public.institutes (id, owner_member_id);
