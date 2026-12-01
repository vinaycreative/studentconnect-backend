# Changelog

Track meaningful *completed* user-visible features and notable architectural changes. Do not duplicate Git history, unfinished tasks, or decisions.

## Unreleased
- Initial reusable backend foundation (not a configured product).
- Reset backend to clean foundation: removed outdated business implementations, identity endpoints, legacy auth/tenant/RBAC middleware, obsolete migrations, and domain tests pending updated product and logical database architecture specifications.
- Approved core technical decisions (`DEC-2026-001` through `DEC-2026-004`) and authored the Institute Foundation SQL migrations (12 tables, integrity triggers, least-privilege grants, and RLS policies; database execution verification pending local Docker setup).
