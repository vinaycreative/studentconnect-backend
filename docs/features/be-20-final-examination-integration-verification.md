# BE-20 — Final Examination Integration, Security & Load Verification

- **Status:** NOT READY on `feat/be16-examination-attempt-engine`, at the user's direction to continue on the same branch.
- **Scope reviewed:** BE-11 through BE-19 migrations, source, APIs, tests and documentation. BE-15 is an architecture review document with unresolved approval items; BE-16 and BE-17 feature documents explicitly list unfinished student runtime work.
- **Code changes made:** Enforced configured result/answer release policies for existing practice read APIs and updated the database security catalog regression to allow only the sanitized public achievement RPC. No migration or new product flow was added.

## Verification environment and results

- A fresh, isolated PostgreSQL 17 Supabase project replayed all 87 migrations from an empty local volume, including BE-19 migrations `20261217200010` and `20261217200011`. The existing development database was not reset. The isolated project was stopped and its temporary volumes removed after checks.
- `supabase db lint --local` completed with warnings. Warning ownership and impact are assessed below; no migration failed.
- Generated TypeScript types from the clean replay match `src/types/supabase.ts` when whitespace is ignored (`public` and `graphql_public` schemas).
- Complete existing backend suite: **66 files, 217 tests passed**, 0 failures, in 63.73 seconds. This includes offline exam/result/reporting and BE-19 integration coverage; there is no BE-16/17 attempt lifecycle integration test.
- Added policy unit coverage: two tests for attempt result and answer visibility. Existing evaluator unit tests also pass (two tests).
- `supabase/tests/milestone_01_security.sql` passes on local DB. It now permits only the exact `get_public_student_achievements(text,uuid,boolean,integer,integer)` anonymous RPC and verifies online question/attempt tables have no anonymous reads or direct client write policies.
- Typecheck, ESLint, production build and `git diff --check` pass after the code change.
- No performance/load test was run: no supported online attempt start/save/submit/expiry APIs exist to load test. No remote database operation, commit, push, merge or CRM edit occurred.

## BE-15 product decision register

Approved behavior in `DEC-2026-002`, `DEC-2026-041`, `DEC-2026-042`, and `DEC-2026-043` is not reopened here. In particular, custom Supabase-compatible JWT authentication is the approved strategy; offline exam lifecycle/eligibility/RBAC and official result calculations/publication/correction rules are settled; and BE-19 keeps photos disabled without revocable object access and requires guardian evidence for minors or unknown age. `DEC-2026-043` still says product review is required before external public showcase use.

The following proposed BE-15 decisions have no approved decision record. Recommendations are proposals for product approval, not approved requirements.

| Decision requiring approval | Current behavior | Alternatives | Recommendation | Existing impact and implementation needed |
|---|---|---|---|---|
| Competitive availability, duration and attempt limits | Online configuration requires start/end timestamps; `duration_minutes` may be null for both purposes. Competitive attempts are hard-set to one in the RPC even if a different `max_attempts` is sent; practice `0` means unlimited. There is no maximum duration. | Require duration for competitive and allow optional practice duration; permit multiple competitive attempts; or keep one competitive attempt. | Require a duration and bounded availability window for competitive exams; default to one attempt; retain configurable limits/unlimited attempts for practice. | Offline scheduling is unaffected. Validate by purpose and stop silently ignoring the competitive `max_attempts` input; add configuration tests. |
| Competitive result and answer release defaults | API defaults `result_visibility` to `immediate_score` and `answer_visibility` to `after_submission`; the database column default for result visibility is `after_publication`. Practice `after_publication` has no publication workflow, so result metrics remain hidden. | Immediate, after exam closing, or after official publication; practice can publish per attempt or use after-submission/closing only. | Competitive scores and answer keys should release after the existing exam-wide official publication; practice review should release after submission by default. Disallow practice `after_publication` until a practice publication operation exists. | Offline DEC-042 publication is unchanged. Align API/DB defaults and add purpose/policy validation and API tests. |
| Negative online total score | The evaluator currently allows totals below zero. BE-12 official marks validation accepts only `0..max_marks`; online-to-official integration is absent. | Clamp the final score at zero; or preserve negative totals and extend official result validation/calculation/reporting. | Clamp competitive official totals at zero to preserve the approved BE-12 contract; retain per-question negative deductions. Keep any practice display choice explicit. | If negative totals are chosen instead, a forward migration and report/ranking/calculator review are required. This decision affects online grading, percentage and ranking. |
| Active attempts on cancellation/reschedule and expiry mechanism | BE-11 cancellation transitions exist; attempts have no runtime lifecycle or finalizer. No scheduler/worker is configured. | Let active attempts finish their original deadline; terminate/invalidate them immediately; or introduce a cutoff policy. Expiry could use an existing scheduler if one is adopted, a managed scheduled invocation, or a database scheduler. | Block new starts after cancel/reschedule; preserve active attempt deadlines; expire attempts automatically at their stored deadline with an idempotent scheduled finalizer. Do not extend existing deadlines when rescheduling. | This changes only online behavior. Choose the scheduler/operation owner before adding infrastructure; implement and test restart-safe expiry. |
| Competitive reattempt authorization and result replacement | Configuration forces competitive `max_attempts=1`, but there is no reattempt, invalidation or official result linkage flow. | No reattempts; or staff-authorized reattempt after explicit invalidation with immutable history. | Keep one valid competitive result; permit a reattempt only after an authorized, reasoned invalidation that preserves the prior attempt and replaces the official result transactionally. | Requires attempt events/authorization and BE-12 linkage; no offline result contract should change. |
| Absent ranking eligibility and tied rewards | BE-18 excludes absent/incomplete results from ranking, assigns equal scores the same rank, and allocates the configured award to every tied eligible student. No BE-18 approval decision records the tie cost policy. | Rank absent students at zero or exclude them; split a prize pool, award each tied student the full configured reward, or require a manual tie decision. | Exclude absent/incomplete students; keep shared rank positions; define rewards as per-winner awards so each tied winner receives one full award, with the total quantity/cost visible before publication. | Official absence grade behavior from DEC-042 stays unchanged. If reward semantics differ, update confirmation UI/API and add tied-rank tests. |
| Reuse of practice questions in competitive exams | Practice review can expose answer keys after configured release. The same bank question may be attached to a competitive exam; no disclosure history or reuse guard exists. | Permit reuse; prohibit a disclosed source question; or require a new reviewed version before competitive use. | Prohibit exact previously disclosed question versions in competitive exams; require a new version and review. | Requires tracking disclosure/version identity and enforcing it when attaching/publishing questions. Until then, reuse is a known competitive-integrity risk. |
| Question image storage and public media retention | Question JSON can contain arbitrary content, but shared storage has metadata only. DEC-043 disables public student photos until revocable object access exists; retention/cache policy is not defined. | Text-only initial release; approved shared private storage for question images; future revocable public photo storage with defined deletion/cache rules. | Keep questions text-only until shared storage is approved and implemented; keep public photos disabled. Decide retention before enabling any public media. | No storage or retention migration should be added before choosing provider/access policy. Guardian consent requirements are already recorded in DEC-043 and are not being asked again. |
| Reminder policy and load targets | In-app publication/result notifications are transactional. Reminders, cancellation/reschedule notifications and scheduled processing are absent. The architecture review proposes 500 starts in 30 seconds, 50 answer writes/sec for five minutes, 500 submissions in 60 seconds, p95 save ≤500 ms and p95 result retrieval ≤1 second. | Defer reminders; or define lead times and timezone rules. Adopt or adjust the proposed load targets with operations. | Defer reminders until a scheduler exists and approve the stated BE-15 load targets as the first local acceptance baseline, subject to test-environment capacity. | Reminder events need scheduling/cancellation semantics. Load targets require an operational test fixture; no production-capacity claim follows from local results. |

### Database lint warning assessment

The captured lint output has no BE-16, BE-17 or BE-18 warnings. These warnings are mapped by their defining migration:

| Warning(s) | Origin | Assessment |
|---|---|---|
| `private.allocate_institute_identifiers`; `private.allocate_subscription_code`; `private.allocate_branch_code`; `private.allocate_employee_code`; `private.allocate_professor_code`; `private.allocate_course_code`; `private.allocate_subject_code`; `private.allocate_classroom_code`; `private.allocate_batch_code` — shadowed/unused loop variable `v_attempt` | Foundation, subscriptions and academic structure migrations before BE-16 | Existing allocator lint advisories; no observed correctness, security or measured performance defect. Non-blocking. |
| `public.set_academic_course_branch_pricing` unused `v_row`; `public.assign_professor_subject` unused `v_prof`; `public.revoke_institute_member_role` unused `v_member`/`v_role` | Academic structure/RBAC migrations before BE-16 | Unused-local advisories in unrelated RPCs. Non-blocking; outside BE-20 scope. |
| `public.get_course_academic_performance` and `public.get_subject_academic_performance` unused `v_tz` | BE-13 reporting migration `20261216200032` | Existing reporting lint advisories. Reporting integration tests pass; no demonstrated defect. Non-blocking. |
| `public.manage_academic_lecture` unused `v_tz` | BE-01 timetable/lecture migration `20261216200001` | Existing scheduling lint advisory. Non-blocking and unrelated to examination attempts. |
| `public.manage_institute_attendance_visit_pre_daily` unused `v_after` | BE-04/05/08 attendance migrations before BE-16 | Existing attendance lint advisory, unrelated to examinations. Non-blocking. |
| `public.manage_student_achievement` initializes `v_display jsonb` from `'{}'` with an implicit cast | BE-19 migration `20261217200010` | BE-19 lint advisory. The literal cast succeeds and BE-19 publish integration passes; not a security/correctness/performance blocker. An explicit cast would be cleanup only, not a required schema migration. |

Earlier milestone logs report database lint warnings but do not preserve a complete raw before-BE-16 warning list. Migration provenance establishes the non-BE19 functions predate this examination series; exact historical warning-count comparison is unavailable.

## Acceptance matrix

| Area | Result | Evidence or blocker |
|---|---|---|
| 1. Database schema and migration replay | PASS | Fresh isolated replay of all 87 migrations; no dev DB reset. DB lint completes with warnings listed above. |
| 2. Offline examination lifecycle | PARTIAL | Existing exam, result, correction, ranking, reward and achievement integration tests pass; no single verification run covers every requested notification/reporting path together. |
| 3. Online competitive lifecycle | FAIL | Question/configuration publishing exists, but student discovery/start/resume/save/submit/results APIs and transactional attempt RPCs do not exist. |
| 4. Practice test lifecycle | FAIL | Discovery/progress/history/review read APIs exist, but no supported attempt creation, answer-save, submit or retry flow can create their data. |
| 5. Examination creation/configuration | PARTIAL | Offline CRUD and online configuration/question attachment/publication exist. Duplication and full online validation are absent. |
| 6. Attempt timing and expiry | FAIL | No server attempt lifecycle or configured expiry scheduler/worker exists. |
| 7. Answer persistence and concurrency | FAIL | Attempt/answer tables exist, but there are no atomic start/save/submit RPCs or runtime concurrency checks. |
| 8. Automatic evaluation accuracy | PARTIAL | Two evaluator unit tests cover exact single/multiple choice, negative marks, unanswered and subject totals. No persisted attempt integration or official-result reconciliation exists. |
| 9. Answer-key security | PARTIAL | RLS/catalog checks pass and practice release gates are fixed. No student question retrieval path exists to audit end to end; practice questions disclosed with answers can still be reused in competitive exams. |
| 10. Rankings and leaderboards | PARTIAL | Offline finalized ranking/refinalization integration passes. Competitive online results cannot feed rankings. |
| 11. Rewards | PARTIAL | Offline allocation/confirmation/distribution is exercised. Online reward eligibility is unimplemented. |
| 12. Student achievements | PARTIAL | BE-19 rank/reward generation integration passes for offline source results. Online source results are unavailable. |
| 13. Public showcase and consent | PARTIAL | Sanitized publication, guardian evidence, featured ordering and withdrawal integration pass. Photos remain disabled pending revocable storage access. |
| 14. Correction and reconciliation | PARTIAL | Offline result correction, ranking refinalization and achievement invalidation paths are covered. Online reevaluation/reconciliation is absent. |
| 15. Notifications | PARTIAL | Transactional in-app exam/result notification triggers exist. Reminder scheduling, reschedule/cancel notices, completion events and restart/retry worker behavior are not implemented. |
| 16. Authorization and tenant isolation | PARTIAL | Offline CRM RBAC/branch/cross-tenant tests and catalog/RLS checks pass. Student login issuance and online attempt ownership cannot be verified end to end. |
| 17. Academic performance reporting | PARTIAL | Offline report aggregation integration passes. Practice and online competitive performance are not present in official reports. |
| 18. Load and concurrency | NOT VERIFIED | No attempt APIs to load test; no 50–500 student scenarios or sustained autosave run. |
| 19. Previous milestone regressions | PASS | Complete suite: 66/66 files, 217/217 tests passed. |
| 20. API and project documentation | PARTIAL | BE-16/17 documents accurately identify missing work; practice docs updated for visibility/reuse limitations. CRM synchronization and scheduled-processing instructions remain blocked on missing runtime. |
| 21. Git and deployment readiness | NOT READY | Current branch contains BE-16–BE-19 commits but is not merged into `dev`; BE-15 approval remains unresolved. Online attempt runtime and worker prerequisites block release. |

## Confirmed defects found and fixed

1. Practice history, progress and discovery could expose result fields before `result_visibility`; practice answer review returned correct choices/explanations without enforcing `answer_visibility`. Existing read APIs now follow those policies, and two policy unit tests were added.
2. The generic security catalog regression rejected the explicitly public, sanitized BE-19 showcase RPC. It now allowlists the exact function signature and asserts no anonymous access to online question/attempt tables or direct client write policies.

## Blocking work and risks

- Implement and locally integration-test the student attempt lifecycle: credential issuance/linking, discovery, idempotent start/resume, versioned answer persistence, submit/evaluate transaction, official competitive result integration, and authorized invalidation/reattempt behavior.
- Provide actual scheduled expiry processing and verify it across process restart; no scheduler or worker is present in this checkout.
- Add end-to-end offline, competitive and practice test scenarios using authenticated student API requests. Existing tests do not exercise online attempts.
- Define and enforce policy for reusing questions after their correct answers have been shown in a practice test. Current question-bank references do not prevent that integrity risk.
- Run realistic concurrency/load tests after the attempt service exists. Local benchmarks cannot establish production capacity.
- Complete BE-15 decision approval and bring BE-15–BE-19 onto `dev` before CRM API documentation synchronization. Current `origin/dev` is `baa633d` and does not contain the four examination feature commits on this branch.
- Public student photos remain unavailable until revocable object-scoped storage access exists. Practice `after_publication` result visibility cannot release without a practice publication path.

## Changes and handoff

- API response privacy behavior changed for practice score and answer visibility; see `docs/api/academic-practice-notifications.md`.
- Updated regression: `supabase/tests/milestone_01_security.sql`.
- Added unit coverage: `tests/exam-attempt-visibility.unit.test.ts`.
- Added helper: `src/modules/academic/exam-attempts/visibility.ts`.
- No database migration was required. `src/types/supabase.ts` matches the clean replay.
- Branch review against the locally cached `origin/dev`: `origin/dev...HEAD` is `0 behind / 4 ahead`; merge base is `baa633d`. The four ahead commits are BE-16 (`1f382b3`), BE-17 (`6ab24d8`), BE-18 (`a002a6f`), and BE-19 (`b53b175`). There is no separate BE-15 commit; its architecture review document is included in the BE-16 commit. There is no BE-20 commit yet.
- No migration version conflict is visible against cached `origin/dev`: the BE-16–19 migration chain is `20261217200000`–`20261217200011`, and it replayed after the existing `20261216200033` history. No merge conflict is expected for a fast-forward from the cached `dev` ancestor. The remote `dev` ref was not fetched during this continuation, so its freshness is unverified.
- Current branch: `feat/be16-examination-attempt-engine`, HEAD `b53b175` before this verification diff. All uncommitted changes are BE-20 visibility/security/documentation updates; no unrelated modifications were found. No commit, push or merge occurred.
- Safest future integration: finish the attempt/auth/expiry implementation and product approvals on this existing branch, run BE-20 integration/load checks, then commit the completed BE-20 changes and fast-forward `dev`. Do not cherry-pick or rewrite the four existing feature commits. The user directed continuation on this branch; the separate commit/push/merge gates in `AI_RULES.md` remain applicable, and blockers currently prevent integration.

## Final status

**BLOCKED — IMPLEMENTATION OR VERIFICATION REQUIRED.** Critical online attempt lifecycle, student credential issuance, expiry processing and load verification remain incomplete. Product approvals listed above are also outstanding. CRM API synchronization and frontend implementation should wait.
