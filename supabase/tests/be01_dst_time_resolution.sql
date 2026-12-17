-- Run against a migrated local/disposable database with psql -v ON_ERROR_STOP=1.
do $$
declare
  v_gap timestamptz;
  v_overlap timestamptz;
  v_normal timestamptz;
begin
  v_gap := private.resolve_academic_local_timestamp(timestamp '2025-03-09 02:30', 'America/New_York');
  if v_gap is not null then
    raise exception 'Expected nonexistent spring-forward local time to be skipped; got %', v_gap;
  end if;

  v_overlap := private.resolve_academic_local_timestamp(timestamp '2025-11-02 01:30', 'America/New_York');
  if v_overlap <> timestamptz '2025-11-02 05:30:00+00' then
    raise exception 'Expected earlier fall-back instant 2025-11-02 05:30:00+00; got %', v_overlap;
  end if;

  v_normal := private.resolve_academic_local_timestamp(timestamp '2025-02-10 09:30', 'America/New_York');
  if v_normal <> timestamptz '2025-02-10 14:30:00+00' then
    raise exception 'Unexpected normal local-time conversion: %', v_normal;
  end if;
end $$;
