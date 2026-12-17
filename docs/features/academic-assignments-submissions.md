# Feature: Academic Assignments & Submissions (BE-10)

- **Status:** In progress
- **Branch:** `codex/be-10-assignments-submissions`

## Goal & scope

Provide institute staff and assigned professors with APIs to publish assignments, manage batch/enrollment audiences, record submissions, evaluate work, and view CRM summaries. Reuse the BE-09 academic module patterns, effective-dated enrollment model, and private `shared_files` metadata.

Student self-service submission is deferred because the repository has no student authentication. Binary upload/download is deferred because the shared file provider and signed access flow are not configured. Existing file references may be used only where access is already authorized; no public file URLs are introduced.

## Contracts

- **API:** `/v1/institutes/:instituteId/academic-assignments` CRUD/list/detail, targets, publish/close/cancel/archive; assignment submission list/create/update; evaluation; student CRM assignment list; assignment summary.
- **Auth/authorization:** institute authentication, active subscription, `academic.enabled`, assignment read/manage permissions, branch scope, and effective professor batch teaching assignments. Student CRM lookups additionally require enrollment read permission. No student actor is impersonated.
- **Data:** Reuse the three logical entities in `05-academic-operations.md`; no recipient/history table is added. Writes use authenticated transactional RPCs; RLS protects reads and tenant scope.
- **Eligibility:** Batch audience is evaluated against effective-dated batch participation on `published_at` in the institute timezone. Explicit enrollment targets support authorized individual additions. Overlapping targets are deduplicated. Historical access is based on the publication instant, not current batch membership.
- **Lifecycle:** `draft -> published -> closed|cancelled -> archived`; publish requires a target. Published instructions, subject, mode and targets are immutable except adding an explicit enrollment target. Deadline is an absolute UTC instant; late submissions are accepted until staff closes the assignment and are reported as late from `submitted_at > due_at`.
- **Submissions/evaluation:** One logical submission per assignment/enrollment. A returned submission may be updated in place; there is no attempt/version history table. Only authorized staff/professors may record offline work, evaluate, or correct evaluation. Marks are optional for ungraded work and cannot exceed `max_marks`. Evaluation and feedback remain visible in CRM APIs; student self-service visibility awaits student authentication.
- **Attachments:** Only validated existing private file metadata references are accepted; this feature does not upload bytes or issue file URLs.

## Acceptance criteria & verification

| ID | Observable result | Test / evidence | Status |
| --- | --- | --- | --- |
| AC-01 | Assignment audience, lifecycle, submissions and evaluation are tenant and branch scoped | Authenticated integration test covers tenant denial; transactional RPC enforces branch and professor scope | Passed for tenant isolation; professor scope test pending |
| AC-02 | Batch eligibility uses effective-dated participation and preserves access after transfer | Local integration test transfers effective membership after publication and verifies preserved eligibility | Passed |
| AC-03 | Duplicate submission requests cannot create multiple logical rows | Unique constraint and authenticated duplicate submission integration test | Passed |
| AC-04 | Student self-service and binary upload are not exposed without their dependencies | CRM-only routes; file references require private metadata validation | Passed |
| AC-05 | Professor assignment and selected-branch write restrictions are enforced | Authenticated RPC checks active teaching assignments and branch access; dedicated professor-token scenario pending | Partial |

## Plan / checkpoints

- [x] Audit BE-09, logical schema and current auth/storage boundaries
- [x] Add forward migrations, transactional RPCs and generated database types
- [x] Implement validation, routes and services
- [ ] Add dedicated professor-token/branch-scope test
- [x] Run full test suite and clean migration replay on a separate disposable stack; do not reset the existing database
- [x] Update workflow state and changelog

## Handoff

- Student Portal authentication and private binary storage remain separate follow-up work. Corrections overwrite the current evaluation; there is no evaluation version history.
- Full verification currently passes 58 test files / 193 tests, typecheck, lint, production build, local migration application, and isolated clean migration replay. Database lint exits successfully with pre-existing warnings in unrelated functions.
- No local database reset or remote database operation is authorized by this feature.
