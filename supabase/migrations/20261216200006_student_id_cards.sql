-- Student ID card issuance, replacement, revocation and scan resolution.
-- Card layout and barcode rendering remain client responsibilities.

create table public.student_id_cards (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  student_id uuid not null,
  card_token text not null,
  source text not null,
  status text not null default 'active',
  issued_at timestamptz not null default now(),
  issued_by uuid not null,
  revoked_at timestamptz,
  revoked_by uuid,
  revocation_reason text,
  constraint uq_student_id_cards_tenant_id unique (institute_id, id),
  constraint uq_student_id_cards_identifier unique (institute_id, card_token),
  constraint fk_student_id_cards_student foreign key (institute_id, student_id)
    references public.students(institute_id, id) on delete restrict,
  constraint fk_student_id_cards_issuer foreign key (institute_id, issued_by)
    references public.institute_members(institute_id, id) on delete restrict,
  constraint fk_student_id_cards_revoker foreign key (institute_id, revoked_by)
    references public.institute_members(institute_id, id) on delete restrict,
  constraint chk_student_id_cards_token_nonempty check (btrim(card_token) <> '' and char_length(card_token) <= 256),
  constraint chk_student_id_cards_source check (source in ('studentconnect', 'external')),
  constraint chk_student_id_cards_status check (status in ('active', 'revoked')),
  constraint chk_student_id_cards_lifecycle check (
    (status = 'active' and revoked_at is null and revoked_by is null and revocation_reason is null)
    or (status = 'revoked' and revoked_at is not null and revocation_reason is not null and btrim(revocation_reason) <> '')
  )
);

create unique index uq_student_id_cards_active_student
  on public.student_id_cards (institute_id, student_id)
  where status = 'active';
create index idx_student_id_cards_student_history
  on public.student_id_cards (institute_id, student_id, issued_at desc);

alter table public.student_id_cards enable row level security;
create policy student_id_cards_select on public.student_id_cards
  for select to authenticated
  using (
    private.has_institute_permission(institute_id, 'student.profiles.read')
    or private.has_institute_permission(institute_id, 'student.profiles.manage')
  );
grant select on public.student_id_cards to authenticated;
revoke insert, update, delete on public.student_id_cards from authenticated;

create or replace function private.revoke_archived_student_id_cards()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'archived' and old.status is distinct from new.status then
    update public.student_id_cards
    set status = 'revoked', revoked_at = now(),
        revoked_by = private.current_institute_member_id(new.institute_id),
        revocation_reason = 'student_archived'
    where institute_id = new.institute_id and student_id = new.id and status = 'active';
  end if;
  return new;
end;
$$;
revoke all on function private.revoke_archived_student_id_cards() from public, anon, authenticated;
create trigger trg_revoke_archived_student_id_cards
  after update of status on public.students
  for each row execute function private.revoke_archived_student_id_cards();

create or replace function public.manage_student_id_cards(
  p_institute_id uuid,
  p_action text,
  p_payload jsonb default '{}'::jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_item jsonb;
  v_ids uuid[];
  v_student public.students%rowtype;
  v_institute public.institutes%rowtype;
  v_card public.student_id_cards%rowtype;
  v_old_card public.student_id_cards%rowtype;
  v_member uuid;
  v_token text;
  v_source text;
  v_result jsonb := '[]'::jsonb;
  v_card_id uuid;
  v_reason text;
  v_count integer;
begin
  if p_action not in ('issue', 'replace', 'revoke') then
    raise exception 'CARD_INVALID_PAYLOAD' using errcode = '22023';
  end if;
  if p_institute_id not in (select private.user_institute_ids())
     or not private.has_institute_permission(p_institute_id, 'student.profiles.manage') then
    raise exception 'CARD_ACCESS_DENIED' using errcode = '42501';
  end if;
  if not exists (select 1 from public.institutes i where i.id = p_institute_id and i.status = 'active') then
    raise exception 'INSTITUTE_NOT_ACTIVE' using errcode = '42501';
  end if;
  perform private.assert_institute_subscription_active(p_institute_id);

  v_member := private.current_institute_member_id(p_institute_id);
  if v_member is null then raise exception 'CARD_ACCESS_DENIED' using errcode = '42501'; end if;
  select * into v_institute from public.institutes i where i.id = p_institute_id;

  if p_action = 'issue' then
    if jsonb_typeof(p_payload->'cards') <> 'array'
       or jsonb_array_length(p_payload->'cards') < 1 then
      raise exception 'CARD_INVALID_PAYLOAD' using errcode = '22023';
    end if;
    if jsonb_array_length(p_payload->'cards') > 100 then
      raise exception 'CARD_BULK_LIMIT_EXCEEDED' using errcode = '22023';
    end if;
    if exists (
      select 1 from jsonb_array_elements(p_payload->'cards') e
      where not (e ? 'student_id')
        or exists (select 1 from jsonb_object_keys(e) k where k <> all(array['student_id', 'external_identifier']))
    ) then
      raise exception 'CARD_INVALID_PAYLOAD' using errcode = '22023';
    end if;
    select array_agg(distinct (e->>'student_id')::uuid order by (e->>'student_id')::uuid)
      into v_ids from jsonb_array_elements(p_payload->'cards') e;
    select count(*) into v_count from jsonb_array_elements(p_payload->'cards');
    if cardinality(v_ids) <> v_count then raise exception 'CARD_INVALID_PAYLOAD' using errcode = '22023'; end if;

    -- Lock all profiles in stable order so overlapping bulk requests serialize without deadlocks.
    for v_student in
      select s.* from public.students s
      where s.institute_id = p_institute_id and s.id = any(v_ids)
      order by s.id for update
    loop
      if v_student.status <> 'active' then raise exception 'CARD_STUDENT_INACTIVE' using errcode = '23514'; end if;
    end loop;
    select count(*) into v_count from public.students s where s.institute_id = p_institute_id and s.id = any(v_ids);
    if v_count <> cardinality(v_ids) then raise exception 'CARD_STUDENT_NOT_FOUND' using errcode = 'P0002'; end if;

    for v_item in select value from jsonb_array_elements(p_payload->'cards') loop
      if exists (
        select 1 from public.student_id_cards c
        where c.institute_id = p_institute_id and c.student_id = (v_item->>'student_id')::uuid and c.status = 'active'
      ) then raise exception 'CARD_ALREADY_ACTIVE' using errcode = '23505'; end if;
      select * into v_student from public.students s
        where s.institute_id = p_institute_id and s.id = (v_item->>'student_id')::uuid;
      v_token := nullif(v_item->>'external_identifier', '');
      v_source := case when v_token is null then 'studentconnect' else 'external' end;
      if v_token is null then v_token := 'SC-' || upper(replace(gen_random_uuid()::text, '-', '')); end if;
      begin
        insert into public.student_id_cards(institute_id, student_id, card_token, source, issued_by)
        values (p_institute_id, v_student.id, v_token, v_source, v_member) returning * into v_card;
      exception when unique_violation then
        raise exception 'CARD_IDENTIFIER_IN_USE' using errcode = '23505';
      end;
      v_result := v_result || jsonb_build_array(jsonb_build_object(
        'card', to_jsonb(v_card),
        'student', jsonb_build_object('id', v_student.id, 'name', concat_ws(' ', v_student.first_name, v_student.last_name), 'student_code', v_student.student_code, 'photo_url', v_student.photo_url),
        'institute', jsonb_build_object('id', v_institute.id, 'name', v_institute.name, 'email', v_institute.email, 'phone', v_institute.phone, 'address', v_institute.address, 'city', v_institute.city, 'state', v_institute.state, 'logo_url', v_institute.branding->>'logo_url')
      ));
    end loop;
    return jsonb_build_object('cards', v_result);
  end if;

  if p_action in ('replace', 'revoke') then
    begin v_card_id := (p_payload->>'card_id')::uuid;
    exception when others then raise exception 'CARD_INVALID_PAYLOAD' using errcode = '22023'; end;
    select * into v_old_card from public.student_id_cards c
      where c.institute_id = p_institute_id and c.id = v_card_id;
    if not found then raise exception 'CARD_NOT_FOUND' using errcode = 'P0002'; end if;
    select * into v_student from public.students s
      where s.institute_id = p_institute_id and s.id = v_old_card.student_id for update;
    if not found then raise exception 'CARD_STUDENT_NOT_FOUND' using errcode = 'P0002'; end if;
    select * into v_old_card from public.student_id_cards c
      where c.institute_id = p_institute_id and c.id = v_card_id for update;
    if v_old_card.status <> 'active' then raise exception 'CARD_NOT_ACTIVE' using errcode = '23514'; end if;

    if p_action = 'revoke' then
      v_reason := nullif(btrim(p_payload->>'reason'), '');
      if v_reason is null or char_length(v_reason) > 500 then raise exception 'CARD_INVALID_PAYLOAD' using errcode = '22023'; end if;
      update public.student_id_cards set status = 'revoked', revoked_at = now(), revoked_by = v_member, revocation_reason = v_reason
      where id = v_old_card.id returning * into v_card;
      return to_jsonb(v_card);
    end if;

    if v_student.status <> 'active' then raise exception 'CARD_STUDENT_INACTIVE' using errcode = '23514'; end if;
    if exists (select 1 from jsonb_object_keys(coalesce(p_payload, '{}'::jsonb)) k where k <> all(array['card_id', 'external_identifier'])) then
      raise exception 'CARD_INVALID_PAYLOAD' using errcode = '22023';
    end if;
    v_token := nullif(p_payload->>'external_identifier', '');
    v_source := case when v_token is null then 'studentconnect' else 'external' end;
    if v_token is null then v_token := 'SC-' || upper(replace(gen_random_uuid()::text, '-', '')); end if;
    update public.student_id_cards set status = 'revoked', revoked_at = now(), revoked_by = v_member, revocation_reason = 'replaced'
    where id = v_old_card.id;
    begin
      insert into public.student_id_cards(institute_id, student_id, card_token, source, issued_by)
      values (p_institute_id, v_student.id, v_token, v_source, v_member) returning * into v_card;
    exception when unique_violation then
      raise exception 'CARD_IDENTIFIER_IN_USE' using errcode = '23505';
    end;
    return jsonb_build_object(
      'card', to_jsonb(v_card),
      'student', jsonb_build_object('id', v_student.id, 'name', concat_ws(' ', v_student.first_name, v_student.last_name), 'student_code', v_student.student_code, 'photo_url', v_student.photo_url),
      'institute', jsonb_build_object('id', v_institute.id, 'name', v_institute.name, 'email', v_institute.email, 'phone', v_institute.phone, 'address', v_institute.address, 'city', v_institute.city, 'state', v_institute.state, 'logo_url', v_institute.branding->>'logo_url')
    );
  end if;
  raise exception 'CARD_INVALID_PAYLOAD' using errcode = '22023';
end;
$$;
revoke all on function public.manage_student_id_cards(uuid, text, jsonb) from public, anon;
grant execute on function public.manage_student_id_cards(uuid, text, jsonb) to authenticated;

create or replace function public.resolve_student_id_card(p_institute_id uuid, p_card_token text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_result jsonb;
begin
  if p_institute_id not in (select private.user_institute_ids())
     or not (private.has_institute_permission(p_institute_id, 'student.profiles.read')
       or private.has_institute_permission(p_institute_id, 'student.profiles.manage')) then
    raise exception 'CARD_ACCESS_DENIED' using errcode = '42501';
  end if;
  perform private.assert_institute_subscription_active(p_institute_id);
  select jsonb_build_object(
    'student_id', s.id,
    'student_code', s.student_code,
    'name', concat_ws(' ', s.first_name, s.last_name),
    'photo_url', s.photo_url
  ) into v_result
  from public.student_id_cards c
  join public.students s on s.institute_id = c.institute_id and s.id = c.student_id
  where c.institute_id = p_institute_id and c.card_token = p_card_token
    and c.status = 'active' and s.status = 'active';
  if v_result is null then raise exception 'CARD_TOKEN_NOT_RESOLVED' using errcode = 'P0002'; end if;
  return v_result;
end;
$$;
revoke all on function public.resolve_student_id_card(uuid, text) from public, anon;
grant execute on function public.resolve_student_id_card(uuid, text) to authenticated;
