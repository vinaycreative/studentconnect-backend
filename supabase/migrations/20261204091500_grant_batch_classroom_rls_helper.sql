-- Migration 18: Grant execute on batch/classroom branch-read RLS predicate to authenticated
-- Authority: docs/database/02-academic-structure.md, docs/database/STANDARDS.md

revoke all on function private.has_batch_or_classroom_branch_read_access(uuid, uuid) from public, anon;
grant execute on function private.has_batch_or_classroom_branch_read_access(uuid, uuid) to authenticated;
