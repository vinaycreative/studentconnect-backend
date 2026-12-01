-- Migration 1: Non-exposed private schema and common trigger helpers
-- Authority: docs/database/STANDARDS.md, docs/DECISIONS.md (DEC-2026-002, DEC-2026-004)

create schema if not exists private;

revoke all on schema private from public, anon;

alter default privileges in schema private
  revoke execute on functions from public, anon, authenticated;

-- Common trigger function to maintain updated_at on mutable entities.
create or replace function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

revoke all on function private.set_updated_at() from public, anon, authenticated;
