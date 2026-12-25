-- WEB-BE-01 follow-up: validate JSON shape and tenant-scoped audit actors.
alter table public.institute_websites
  add constraint institute_websites_draft_config_object check (jsonb_typeof(draft_config) = 'object'),
  add constraint institute_websites_published_config_object check (published_config is null or jsonb_typeof(published_config) = 'object'),
  add constraint institute_websites_created_by_member_fk foreign key (institute_id, created_by)
    references public.institute_members(institute_id, id) on delete restrict,
  add constraint institute_websites_updated_by_member_fk foreign key (institute_id, updated_by)
    references public.institute_members(institute_id, id) on delete restrict;
