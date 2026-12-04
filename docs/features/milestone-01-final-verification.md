# Milestone 01 final verification

Date: 2026-12-04. Scope: Tasks 01–14 and approved remediation. Branch: `codex/milestone-remediation-closure`.

**Local technical verification passed; ready for milestone review and acceptance with the explicit nonblocking deferrals below.** No unresolved high-priority security finding or confirmed functional defect remains in the local implementation. Remote deployment/production readiness is not certified. No remote database was modified and no new business module was started.

## Final verification evidence

| Check | Result |
| --- | --- |
| Clean database reproducibility | `npm run supabase:reset` replayed every forward migration through `20261204150000`; seed completed successfully. Previously applied migrations were not edited. |
| Typecheck, lint, build | All passed using the existing npm commands. |
| Complete suite | `npm test`: **26 files, 102 tests passed; 0 failed, 0 pending/skipped, 0 todo**. |
| Unit coverage | 13 files / 78 tests passed within the complete run. |
| Integration coverage | 13 files / 24 tests passed against local Supabase, including the complete milestone E2E workflow. |
| Database regressions | `supabase/tests/milestone_01_security.sql` passed with `ON_ERROR_STOP=1` after clean reset and tests; command in [local development](../LOCAL_DEVELOPMENT.md). |
| Missing integration configuration | Environment guard explicitly fails before suite registration; verified with cleared credentials and dotenv disabled. |
| Frontend fixture smoke | Seed rerun passed after test cleanup: setup-pending, unsubscribed, active-academic owners, plus platform operator password/MFA. Checks institute status, subscription effectiveness and academic entitlement. |
| Unused TypeScript / whitespace | `tsc --noEmit --noUnusedLocals --noUnusedParameters` and `git diff --check` passed. |
| API contracts | 181 unique method/path registrations across 17 route files reconciled with request validators, response status/envelope handlers and authorization sources. All documentation source links resolve. |

The final complete suite took **28.37 seconds**, versus the supplied remote benchmark of **1088.99 seconds**: **38.39× faster**, **97.39% less elapsed time**, saving **1060.62 seconds**. This is a single-run comparison excluding infrastructure startup, reset and seed; the local suite now has 102 tests rather than the previous 95.

## Finding disposition

| Finding | Disposition | Supporting verification |
| --- | --- | --- |
| H1 related summary hydration | Resolved | `professor-academic-assignments.integration.test.ts` creates/updates courses and batches with only the relevant manage permission, including branch/subject/session summaries. Assignment-only custom roles create expertise and assignments, hydrate professor/batch/subject summaries and filter by branch while unrelated catalog APIs return 403. Mutation responses are 201/200, not misleading 500s. |
| H2 platform anti-escalation | Resolved | `platform-auth.integration.test.ts` denies delegated permission escalation, superadmin assignment/permission changes and modification of a protected account through APIs and direct RPCs. Direct assignment/permission writes and forged-actor calls to the service-only provisioning RPC fail. Supplying a privileged actor in an HTTP body cannot override authenticated identity. |
| H3 seven institute RBAC RPCs | Resolved | `institute-rbac.integration.test.ts` exercises create/update/archive role, set/assign/revoke member role and set branch access directly: all seven reject unsubscribed and naturally expired subscriptions, then suspended and deactivated institutes with an active subscription (28 negative cases). Deactivated membership may fail permission checks before the explicit status gate. |
| H4 token replay/concurrency | Resolved | Both authentication suites rotate multiple times, reuse old tokens and reject successor access/refresh. Simultaneous use of one refresh token yields one success and one `REFRESH_TOKEN_REUSED`, revoking the whole session. Logout racing rotation cannot leave a usable successor. History stores hashes; rotation RPCs are service-only. |
| M1 predefined role protection | Resolved | All five predefined roles reject deactivation/archive and database deletion. Administrator permission removal fails through API/RPC. Primary owner customization of other predefined role permissions succeeds; existing delegated anti-escalation checks pass. |
| M2 response envelopes | Resolved | List controllers and feature specifications use `{data:{collection},pagination:{total,limit,offset}}`; source-linked contracts distinguish unpaginated catalogs, domain DTOs and 204/no-body operations. Existing API tests and the complete suite pass. |
| M3 context / usage | Resolved | Discovery, switching, scoped access and conflicting-context cases pass. Newly reproduced usage leak is fixed at the snapshot RPC: minimal members retain entitlements but receive no detailed usage; explicit usage API returns 403. Authorized usage access succeeds. Direct Supabase snapshot redaction is tested. |
| M4 five FK indexes | Resolved locally | All five named indexes are present and valid after clean migration replay; catalog regression verifies them. Coverage inspected for accepted auth, inviter/revoker membership, override creator and subscription predecessor. Existing non-null partial FK indexes account for the two apparent misses in an unfiltered-index-only query. Hosted advisor recheck deferred below. |
| M5 database-side pagination | Resolved | Forward migration `20261204140000` independently aggregates filtered totals for all four list RPCs (members, employees, professors, courses). Empty pages carry metadata only; repositories discard the null ID while preserving the total. API regressions cover empty datasets, matching/nonmatching search filters and out-of-range offsets. Other paginated repositories use exact counts rather than window counts. |
| M6 unassigned professor expertise | Resolved | Selected-branch manager is denied through API and direct RPC for a professor with no member branch assignments, even with teaching assignments. An all-branch custom assignment manager succeeds without cross-module read grants. |
| Direct PostgREST grant bypass | Resolved | Regression reproduced an unsubscribed owner updating a branch directly. Forward migration `20261204150000` revokes table **and column** writes on branch/employee/professor tables; existing RPC APIs still pass. Institute profile updates retain their existing RLS path with a database eligibility trigger. Tests deny direct unsubscribed branch/staff/profile writes. |
| False archive filters | Resolved | Member/branch `include_archived=false` previously coerced to true. Explicit boolean parsing now preserves false and rejects invalid values; unit and Express regression checks pass. |
| Runtime cleanup / environment / test infrastructure | Resolved for applicable checks | No unused locals/parameters found by TypeScript. Existing validators/utilities retained without broad route refactoring. Local credential discovery, remote opt-in guards, separate unit/integration commands and fail-fast configuration checks pass. No anonymous public RPC execution or authenticated privileged-RPC execution grants remain. |

## Explicit deferrals and limits

- **Hosted Supabase security/performance advisors: deferred.** Verification was local-only as requested. Local catalog checks pass for public-table RLS, empty pinned `search_path` on every public/private SECURITY DEFINER function, anonymous execution, privileged RPC execution, direct mutation grants and the five indexes. These checks are not a hosted advisor run. Apply the two new forward migrations remotely only after separate explicit approval, then recheck hosted advisors.
- **SQL lint cleanup: deferred, nonblocking.** `supabase db lint --local` is not warning-free. Nine identifier allocators have redundant/shadowed loop-variable warnings; branch-pricing, professor-subject and role-revoke functions report unused result variables. No corresponding runtime defect was reproduced. Avoided replacing many otherwise unchanged functions solely for warning cleanup.
- **Future-module lint diagnostics: explicitly deferred.** The linter reports missing `public.students` and `public.student_batch_assignments` inside dynamic SQL. Both functions guard table existence before execution; catalog regression invokes both and verifies zero is returned locally. Revisit when Student Lifecycle is separately approved; no future tables were introduced.
- **Restricted-role manual seed fixtures: deferred.** The four existing development scenarios are verified. Restricted/custom-role scenarios are exercised by integration fixtures; they are not added as permanent seeded frontend accounts.

## Frontend readiness and handoff

Local frontend integration is ready for the implemented milestone APIs. [FRONTEND_CONTRACTS.md](../FRONTEND_CONTRACTS.md) resolves full paths, validators, response statuses/envelopes, DTOs, error-mapping sources and route guards without duplicating schema field definitions. Existing feature specifications were updated for the actual permission, pagination and mutation behavior. This is a reviewed source-linked contract reference, not a newly introduced OpenAPI artifact.

Use `npm run supabase:seed` and the ignored `.local/frontend-accounts.json` (verified mode **0600**) for local credentials. Never publish that file. The platform operator is delegated, not superadmin; subscription payment data is synthetic.

Recommended next action: review this closure report and accept the milestone with its documented nonblocking deferrals. Student Lifecycle remains gated behind that acceptance and a separate implementation request. Work stops here.
