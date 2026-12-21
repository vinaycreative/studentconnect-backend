# SP-BE-21 — Student Portal Final Verification

- **Status:** Supported backend contracts and security verification are complete. Overall portal integration remains **PARTIAL** pending frontend client adoption; institute announcements remain unsupported because no backend feature exists.
- **Branch:** `feat/sp-be-21-student-portal-final-verification`
- **Scope:** Audit of existing Student Portal routes, authorization, database/storage controls, module contracts and CRM compatibility. No frontend files were changed.

## Readiness and API contract matrix

| Module | Backend contract and status | Frontend integration follow-up |
| --- | --- | --- |
| SP-BE-02/03 — Auth and institute context | Student login/session and institute context/discovery exist. Identity resolves per institute. Student/institute/platform token separation is covered by auth integration suites. | Keep institute IDs in query/cache keys and use current `/v1/student` routes; do not use CRM routes with student tokens. |
| SP-BE-04 — Student account lifecycle | Account activation, restriction/restoration, recovery and session APIs exist under student auth and CRM account management. | Use the current institute student access routes for admin management; global account-security routes remain institute independent. |
| SP-BE-06 — Profile and digital ID | `GET /v1/student/institutes/:instituteId/profile` and `/id-card`; profile is allowlisted, ID endpoint returns the active backend card or null. Context remains the enrollment/batch summary source. | Student app profile API currently only wires password/session operations. Add typed reads for profile and ID card; render the active scanner credential without manufacturing a token. |
| SP-BE-07/08 — Courses, batches, schedule and attendance | Course, batch, timetable, lecture, holiday and daily/lecture attendance summary/history routes are available with academic entitlement and institute context. | Use institute timezone and existing date/filter pagination contracts. Context endpoint is sufficient for compact enrollment summary. |
| SP-BE-09 — Fees | Fee summary, agreements, installments, payments, receipts, adjustments and refunds are available behind `fees.enabled`. | Keep financial blocks independently hidden/disabled when fees entitlement is off. |
| SP-BE-10/11 — Private files and materials | Private academic bucket, guarded upload/download and published material discovery/detail APIs exist. Student signed URLs authorize the associated material/assignment/submission first. | Use the file download API and honor signed URL expiry; do not construct permanent public object URLs. |
| SP-BE-12 — Assignments | Published assignment discovery/detail, own submission reads/writes, files and evaluation feedback exist. | Follow assignment lifecycle response states; no faculty/admin routes with student tokens. |
| SP-BE-13/14/15 — Exam discovery and attempts | Offline/competitive discovery and details are read-only. Competitive attempt start/read/review/answer/submit lifecycle exists. Practice discovery/progress/history/review and start/resume/question delivery/answer-save/submit/retry routes are registered. Practice attempts use immutable snapshots, optimistic answer versions, server deadlines, immediate post-submit feedback, and do not write official result rows. | Keep practice separate from formal exams. Use the practice routes and pass an enrollment ID when a student has multiple eligible enrollments. |
| SP-BE-16 — Results and review | Published offline and policy-visible competitive results plus finalized competitive answer review exist. Practice review remains on the practice history API. | Keep practice scores separate from official results. Respect result and answer visibility flags. |
| SP-BE-17 — Rankings, rewards and achievements | Student rankings/rewards, multi-institute achievement history/detail, consent grant/withdrawal, and public showcase routes exist. Public fields remain allowlisted. | Use current identity-wide achievement and consent routes; do not use stale `:instituteId` assumptions for global achievement history. |
| SP-BE-18 — Academic performance | Institute-scoped overview, course and subject performance summaries exist, with practice metrics kept separate from official academic results. | Use overview for summary and course/subject detail routes for drilldown. |
| SP-BE-19 — Notifications | List, unread count, individual/bulk/read-all operations are student-owned and filtered to the selected institute and applicable access state. | Existing student app dashboard still describes notifications as cross-institute and filters them client-side. Remove that workaround and use backend-selected-institute results and unread count. |
| SP-BE-20 — Dashboard | `GET /v1/student/institutes/:instituteId/dashboard` returns bounded profile/context, schedule, attendance, assignment, exam/result, finance and notification summaries. Optional academic/fee entitlements are independent. Announcements are explicitly unavailable because no backend model/API exists. | Existing dashboard client still fetches practice and notifications separately. Consume aggregate for supported sections; keep practice discovery/progress as separate calls. Hide announcements while unavailable. |

The matrix is derived from mounted Express routes, request schemas, shared context middleware, repository/service calls, migrations and integration tests. The older Student Portal `docs/api/README.md`, `docs/api/student-notifications.md`, `docs/features/student-dashboard.md`, and `docs/features/student-profile-id-card.md` still describe several APIs as missing or cross-institute; update those frontend-owned documents when integrating the current contracts. CRM routes remain separate and are not valid student-token contracts.

## Confirmed fixes

1. **Public plan catalog pagination:** `listPublicPlans` previously made one PostgREST request and silently lost plans after the default 1,000-row cap. It now fetches deterministic 500-row pages. A live integration regression checks all 1,100 active published fixtures, then archives them. It reuses one deterministic fixture group on later runs; published versions remain in history under the existing immutability rule, and no scale fixtures remain active.
2. **Ranking notification migration target:** migration `20261222110000_sp_be_19_notification_event_order_fix.sql` dropped the ranking notification trigger from `academic_exam_rankings` but created it on `academic_exam_ranking_entries`, causing a clean replay to fail with duplicate trigger. The drop now targets `academic_exam_ranking_entries`.
3. **Service function search paths:** the security catalog regression found three service-only student-auth `SECURITY DEFINER` functions pinned to `pg_catalog, public`. Forward migration `20261223100000_sp_be_21_final_security_hardening.sql` pins them to `''` while preserving function bodies and grants. It also idempotently restores the ranking notification trigger for databases where the earlier migration already ran.
4. **Practice attempt lifecycle and start failure:** added registered practice attempt routes and isolated scoring/finalization RPCs. Focused HTTP integration first exposed the exact start failure: PostgreSQL has no `min(uuid)` aggregate. Forward migration `20261223120000_sp_be_15_practice_roster_uuid_aggregate_fix.sql` selects an eligible roster assignment deterministically while retaining the enrollment/roster checks. Practice attempt RPCs remain service-role-only and direct student-token writes are denied.

No frontend changes or remote database operations were performed. The forward migration was applied to the existing local database with `supabase migration up --local`; data was not reset. Migration history shows local and recorded database versions through `20261223100000`.

## Security and integrity review

- Student-facing institute routes use student auth plus institute context; academic and financial routes add their module entitlement middleware. Dashboard module blocks are independently entitlement-gated.
- Student identity is resolved from the authenticated account and selected institute. Student-owned APIs scope service queries by resolved student/profile and institute; user-controlled student IDs do not establish identity.
- Direct database security assertions verify RLS on public tables, pinned search paths on `SECURITY DEFINER` routines, public RPC allowlisting, no anonymous exam/attempt reads, no direct attempt writes, and no direct authenticated writes to RPC-owned sensitive tables. The three search-path exceptions were corrected.
- Student RLS policies cover notification/achievement record ownership and exam attempt ownership; student storage access is private and record-association checked. Existing integration coverage exercises cross-student and cross-institute denial for portal modules, direct student DB reads, and student/institute/platform credential isolation.
- CRM attendance scanner and academic/financial workflows remain on institute authentication and their existing services. Backend full-suite regression includes these CRM paths.
- API and database regressions do **not** prove production deployment configuration, hosted Supabase advisor status, browser rendering, or frontend wiring.

## Verification

| Check | Result |
| --- | --- |
| Focused platform catalog regression | Passed: 2 tests; includes 1,100 active published fixture plans |
| Full backend suite | Passed on final state: 70/70 files, 227/227 tests |
| Typecheck | Passed |
| Lint | Passed |
| Build | Passed |
| Direct database security catalog script | Passed with `psql`: `BEGIN`, `DO`, `ROLLBACK` |
| `supabase test db` wrapper | SQL assertions completed without error, but wrapper reported “No plan found” because this file is a plain transactional SQL script, not pgTAP TAP output; direct psql invocation is the valid result |
| `supabase db lint --local` | Completed with warnings only: existing unused/shadowed PL/pgSQL locals and one new `v_enrollment` unused-variable warning in `start_student_practice_attempt`; no migration/lint error. |
| Focused practice lifecycle HTTP integration | Passed: discovery → start → question delivery → concurrent answer save/version conflict → resume → submit/score/review → retry → progress/history; verifies expired-deadline finalization, direct student RPC/table writes denied, finalized immutability, cross-student/cross-institute and tampered path denials, max attempts, and no official result/ranking rows |
| Existing local forward migrations | Passed through `20261223120000`, including SP-BE-15 and SP-BE-21; existing DB was not reset |
| Isolated clean Supabase replay | Passed through `20261223120000`, including both practice migrations; isolated project uses separate ports and was stopped after replay |

## Remaining blockers and release verdict

- **Frontend integration is stale:** dashboard and profile API clients/documents have not been updated for SP-BE-20 and SP-BE-06 contracts. This audit intentionally did not modify frontend applications.
- **Announcements remain unsupported** because no backend publication model or API exists. The dashboard accurately marks this block unavailable.

**Verdict:** backend readiness for currently supported Student Portal features is **READY**. Overall portal integration remains **PARTIAL** until the Student Portal frontend consumes current profile, dashboard, notification, and practice attempt contracts. Announcements are explicitly unsupported and are not fabricated by dashboard responses.
