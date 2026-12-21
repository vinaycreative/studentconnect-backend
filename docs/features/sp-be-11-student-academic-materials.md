# Feature: SP-BE-11 Student Academic Materials

- **Status:** Complete
- **Branch:** `feat/sp-be-11-student-academic-materials`

## Goal & scope
- Provide authenticated student discovery and detail reads for published, currently eligible academic materials.
- Reuse existing enrollment and effective batch targeting, SP-BE-05 context authorization, and SP-BE-10 private file storage.
- No schema changes or write workflows.

## Contracts
- `GET /v1/student/institutes/:instituteId/academic-materials`: optional `course_id`, `subject_id`, `batch_id`, `resource_type` (or `type`), `search`, `limit` (1–100, default 50), and `offset` filters. Returns allowlisted material data with eligible course/batch associations, subject, author, available attachment summaries, external resource URL, and pagination.
- `GET /v1/student/institutes/:instituteId/academic-materials/:materialId`: returns the same safe projection for a single eligible material; unavailable or unauthorized materials return 404.
- Both routes require student authentication, institute membership, subscription and `student_portal.enabled` through `requireStudentAcademicContext`, plus `academic.enabled`.
- File downloads use the SP-BE-10 student route `GET /v1/student/institutes/:instituteId/academic-files/:fileId/download?type=material&id=:materialId`; existing record authorization and 60-second signed URLs apply.

## Acceptance criteria & verification
| ID | Observable result | Test / evidence | Status |
| --- | --- | --- | --- |
| AC-01 | Own published course-targeted material is searchable, filterable, paginated and readable by detail | `tests/academic-materials.integration.test.ts` | Pass |
| AC-02 | Student receives only available private attachment summary and can obtain a short-lived authorized download | `tests/academic-materials.integration.test.ts` | Pass |
| AC-03 | CRM material lifecycle and existing private file behavior remain intact | `tests/academic-materials.integration.test.ts` | Pass |
| AC-04 | Typecheck, lint, build and full backend suite complete | Static checks pass; 68/69 test files pass with one existing unrelated catalog failure | Pass with existing blocker |

## Plan / checkpoints
- [x] Student routes, eligible audience resolution, safe projection and file availability checks.
- [x] Focused student discovery, detail, external resource and signed attachment integration coverage.
- [x] Full suite and static checks; document existing unrelated platform catalog failure.
