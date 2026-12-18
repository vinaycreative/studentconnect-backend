# Milestone 03 final verification (BE-14)

Date: 2026-12-19. Scope: Milestone 03 — Academic Operations (BE-01 through BE-13) and cross-milestone integration with Milestone 01 (Foundation & Institute Management) and Milestone 02 (Student Lifecycle & Fee Management). Branch: `dev`.

**Local backend status: READY (with documented deferred items and local-only transport caveat).** No critical defects or failed required checks remain locally. No remote database operation, commit, push, or merge was performed.

## Verification evidence

| Check | Result |
| --- | --- |
| Clean migration replay (isolated local temp DB `sc_be14_replay_test`) | PASS — all **75 migrations** (`20261201103634`–`20261216200033`) applied cleanly from scratch (`73` public tables, `57` `institute_permissions`); temp DB dropped. Existing local `postgres` DB was not reset. |
| Local migration status & apply | PASS — `20261216200033_be14_academic_privilege_hardening.sql` applied via `supabase migration up --local`. |
| Database security catalog checks | PASS — `supabase/tests/milestone_01_security.sql` passed (`BEGIN`/`DO`/`ROLLBACK`); 0 `public` tables without RLS; 0 `SECURITY DEFINER` functions missing `search_path`. |
| Local database lint | PASS — `npx supabase db lint --local` exited `0` (only pre-existing unused-variable/shadowing warnings). |
| Typecheck, lint, production build | PASS — `npm run typecheck`, `npm run lint`, and `npm run build` exited `0`. |
| Automated test suite | PASS — **64/64 test files, 213/213 tests** passed (0 skipped). |
| Live multi-course lifecycle verification | PASS — end-to-end execution across BE-01–BE-13 plus Milestone 01/02 prerequisites (dual-course student, holiday suppression/regeneration, card replacement, unified scan with course-specific overdue fee approval/denial, 8 concurrent duplicate scans with 0 duplicates, material lifecycle, zero-mark assignment evaluation, exam/publish/correct, batch transfer, course completion, reporting accuracy, and cross-tenant/professor/unauthenticated rejections). |
| DST & timezone helper verification | PASS — `private.resolve_academic_local_timestamp`: spring-forward gap returns `NULL` (skipped), fall-back ambiguity chooses earlier instant, `Asia/Kolkata` and `America/New_York` offsets exact. |
| Hot-path query plans & indexes | PASS — required composite/partial unique indexes present on `student_id_cards`, `academic_attendance_sessions`, `academic_student_attendance`, `academic_student_exam_results`, `academic_timetables`, and `academic_lectures`. |

## Confirmed defects and fixes

| Severity | Issue | Fix & verification |
| --- | --- | --- |
| Medium | `ATTENDANCE_FINALIZED_ASSIGNMENT_IMMUTABLE` (raised when completing/closing an enrollment/assignment in a way that excludes finalized attendance) fell through to `400 ADMISSION_OPERATION_FAILED` in `src/modules/students/admissions/admissions.repository.ts`. | Mapped to `409 ATTENDANCE_FINALIZED_ASSIGNMENT_IMMUTABLE` with a clear message. Added HTTP regression assertion in `tests/academic-lecture-attendance.integration.test.ts`; verified in both integration suite and live lifecycle run. |
| Medium | Fourteen earlier academic/attendance/student ID card tables retained leftover default `anon` privileges and `authenticated` `TRUNCATE` (and `REFERENCES`/`TRIGGER`), and eight internal `private.*` `SECURITY DEFINER` helpers retained default `PUBLIC`/`authenticated` `EXECUTE`. | Forward migration `20261216200033_be14_academic_privilege_hardening.sql` revokes `anon` access and non-`SELECT` `authenticated` privileges on those tables (aligning with BE-11/BE-12), and revokes `EXECUTE` from `public, anon, authenticated` on the 8 internal helpers. Verified zero remaining stray grants and full 75-migration replay. |

## Deferred items and gaps

- **Binary file upload/download (BE-09/BE-10):** uses `shared_files` metadata and HTTPS external links; binary storage adapter, MIME allowlist, and size/quota policy remain pending (`DEC-2026-036`, `DEC-2026-037`).
- **Student Portal self-service APIs:** deferred until `student_auth` exists (`DEC-2026-037`, `DEC-2026-042`). Missing student-facing endpoints include student self-service profile, ID card view, attendance history, timetable/lectures, materials list/download, assignment list/submission, published exam results, and student academic performance report.
- **Prior local-only burst load caveat:** historical `scripts/bench-reception-attendance.ts` observation recorded 5,000 arrivals at 16.67 rps with 0 failures (75.75 ms avg / 196.37 ms P95 / 296.61 ms P99) and clean bursts at concurrency 10/50/100, while concurrency 250/500 saw 29–195/750 `UND_ERR_SOCKET` failures in the local Node/PostgREST transport stack. Not re-benchmarked in BE-14; remains a local-only observation rather than a confirmed application defect.
- **CRM documentation sync:** `studentconnect-crm/docs/api/attendance.md` is outside this repository.
- **Remote deployment:** hosted Supabase migrations and advisor rechecks require separate explicit approval.
- **Minor non-blocking SQL lint warnings:** unused `v_tz` in `get_course_academic_performance` / `get_subject_academic_performance` and pre-existing `v_attempt` shadowing in code-allocator helpers.
