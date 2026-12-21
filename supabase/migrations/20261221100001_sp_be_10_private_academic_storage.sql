-- SP-BE-10: private academic binary storage. Metadata remains in shared_files.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'academic-private-files',
  'academic-private-files',
  false,
  20971520,
  array[
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'image/png', 'image/jpeg', 'image/webp', 'text/plain', 'text/csv', 'application/zip'
  ]
)
on conflict (id) do update set
  name = excluded.name,
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Restrictive policy ensures no permissive policy can grant direct authenticated access
-- to this bucket. Backend service_role operations bypass RLS as intended.
create policy academic_private_files_block_direct_access
on storage.objects as restrictive
for all to anon, authenticated
using (bucket_id <> 'academic-private-files')
with check (bucket_id <> 'academic-private-files');
