# BE-09 — Academic Materials & Resources APIs

**Status:** Core material and audience APIs implemented; binary storage adapter remains pending.  
**Branch:** `codex/be-09-academic-materials`

## Scope and decisions

- Reuse `academic_materials`, `academic_material_targets`, and private `shared_files` metadata. No generic CMS or duplicate file table is introduced.
- Material types are `document`, `image`, `external_link`, and `video_link`; hosted video is out of scope. External links require HTTPS and cannot contain credentials or local hostnames.
- Targets are courses or batches. Subject is optional material metadata. Individual-student, direct-branch, and institute-wide targets are excluded.
- Lifecycle is draft → published → draft when unpublished → archived. Archive is terminal; hard delete is not exposed. Content can be edited only while draft.
- Current access requires an active student profile and active enrollment. Course targets follow active course enrollment; batch targets additionally require the current effective batch assignment. Completed/cancelled enrollments lose access.
- Professors manage batch-targeted materials only for effective active teaching assignments. Staff access follows existing RBAC and branch permissions.
- `shared_files` stores metadata only. BE-09 accepts references to available private file records, but does not upload binaries or issue download URLs. Provider, private access flow, MIME allowlist, and size/quota rules remain required decisions before adding transfer endpoints.
- Student self-service is deferred because student authentication is not implemented; student materials lookup is CRM staff-only and requires enrollment/branch access.

## API

Routes are under `/v1/institutes/:instituteId`. Reads require `academic.materials.read` or `.manage`; writes require active subscription, `academic.enabled`, and `.manage`. Student lookup also requires `student.enrollments.read` or `.manage`.

| Method | Route | Purpose |
| --- | --- | --- |
| `POST` | `/academic-materials` | Create draft with a private file reference or HTTPS link |
| `GET` | `/academic-materials` | Paginated list; status, type, subject, course, batch and title filters |
| `GET` | `/academic-materials/:materialId` | Retrieve material and targets |
| `PATCH` | `/academic-materials/:materialId` | Update draft metadata/resource |
| `PUT` | `/academic-materials/:materialId/targets` | Transactionally replace course/batch audience |
| `POST` | `/academic-materials/:materialId/publish` | Publish with at least one valid target |
| `POST` | `/academic-materials/:materialId/unpublish` | Return published material to draft |
| `POST` | `/academic-materials/:materialId/archive` | Terminal archive |
| `GET` | `/students/:studentId/academic-materials` | CRM lookup of currently eligible published material |

Responses use `{ data }` or `{ data, pagination }`. Material/target writes use authenticated transactional RPCs. RLS limits reads to institute, permission, and applicable branch/teaching scope.

## Verification

- Unit validation tests: `tests/academic-materials.unit.test.ts`.
- Authenticated local integration: `tests/academic-materials.integration.test.ts`.
- Binary upload/download and storage entitlement tests await the storage adapter decision and implementation.
