-- COM-BE-34 follow-up fix: CHECK constraints execute under the writing role.
-- public.communication_settings allows INSERT/UPDATE only by service_role,
-- so service_role needs EXECUTE on the immutable validator function.

grant execute on function private.is_valid_category_channels(jsonb) to service_role;
