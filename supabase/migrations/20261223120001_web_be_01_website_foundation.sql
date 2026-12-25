-- WEB-BE-01 — Website Foundation, Identity & Lifecycle
create table public.institute_websites (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null unique references public.institutes(id) on delete cascade,
  slug text not null unique,
  status text not null default 'draft',
  draft_config jsonb not null,
  published_config jsonb,
  draft_revision integer not null default 1,
  published_revision integer,
  first_published_at timestamptz,
  published_at timestamptz,
  unpublished_at timestamptz,
  created_by uuid,
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint institute_websites_slug_format check (slug = lower(slug) and length(slug) between 3 and 63 and slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  constraint institute_websites_status check (status in ('draft','published','unpublished')),
  constraint institute_websites_draft_revision check (draft_revision > 0),
  constraint institute_websites_published_revision check (published_revision is null or published_revision > 0),
  constraint institute_websites_publication_state check (status <> 'published' or (published_config is not null and published_revision is not null and first_published_at is not null and published_at is not null))
);
create index institute_websites_status_idx on public.institute_websites(status);
create trigger trg_institute_websites_updated_at before update on public.institute_websites
for each row execute function private.set_updated_at();

create or replace function private.guard_institute_website_slug()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.first_published_at is not null and new.slug is distinct from old.slug then
    raise exception 'WEBSITE_SLUG_LOCKED' using errcode = '23514';
  end if;
  if old.first_published_at is not null and new.first_published_at is distinct from old.first_published_at then
    raise exception 'WEBSITE_PUBLICATION_HISTORY_IMMUTABLE' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger trg_institute_websites_slug_guard before update on public.institute_websites
for each row execute function private.guard_institute_website_slug();

insert into public.institute_permissions(key,module,description) values
 ('website.read','website','View institute website'),
 ('website.manage','website','Initialize and manage institute website identity')
on conflict (key) do nothing;
insert into public.institute_role_permissions(institute_id,role_id,permission_id)
select r.institute_id,r.id,p.id from public.institute_roles r cross join public.institute_permissions p
where r.system_key='administrator' and p.key in ('website.read','website.manage')
on conflict do nothing;

alter table public.institute_websites enable row level security;
create policy institute_websites_select on public.institute_websites for select to authenticated
using (private.has_institute_permission(institute_id,'website.read') or private.has_institute_permission(institute_id,'website.manage'));
create policy institute_websites_insert on public.institute_websites for insert to authenticated
with check (private.has_institute_permission(institute_id,'website.manage'));
create policy institute_websites_update on public.institute_websites for update to authenticated
using (private.has_institute_permission(institute_id,'website.manage'))
with check (private.has_institute_permission(institute_id,'website.manage'));
grant select,insert,update on public.institute_websites to authenticated;
