# SP-BE-20 — Student Dashboard API Readiness

- **Status:** Implemented locally
- **Branch:** `feat/sp-be-20-dashboard-api-readiness`

## Dashboard contract

`GET /v1/student/institutes/:instituteId/dashboard` provides a bounded aggregate. It derives the student from `requireStudentInstituteContext`; the endpoint does not accept a student identifier. Student Portal access is always required. Academic and fee blocks are independently disabled when their entitlements are off.

| Dashboard section | Contract/source | Readiness |
| --- | --- | --- |
| Student and institute branding | Dashboard response; existing `/profile`, `/context` remain detailed sources | Supported |
| Active enrollments and current batches | Dashboard response; `/courses` and `/batches` remain detailed sources | Supported |
| Today's and upcoming lectures | Dashboard response; existing `/lectures` remains the detailed source | Supported; institute-local today and 14-day horizon; cancelled lectures excluded |
| Attendance | Dashboard response; existing `/attendance-summary` remains authoritative for custom ranges | Supported; dashboard window is the last 30 institute-local days |
| Pending assignments | Dashboard response; `/academic-assignments` remains the filtered/paginated source | Supported; published/closed audience-targeted records and own submission status |
| Upcoming examinations | Dashboard response; `/exams` remains the detailed source | Supported; roster eligible and not cancelled/completed |
| Recent results | Dashboard response; `/exam-results` remains authoritative for full results | Supported; published offline results and competitive results allowed by visibility policy |
| Fees and installments | Dashboard response reuses `summarizeStudentFinances`; `/fee-summary` and `/installments` remain detailed sources | Supported; reconciled amounts; five upcoming and five overdue items maximum |
| Notifications | Dashboard response uses the selected institute and student identity; `/notifications` and `/unread-count` remain detailed sources | Supported; expiry and module entitlement filters applied before selecting recent rows |
| Institute announcements | No API or publication model exists | Unsupported; marked unavailable, with no fabricated records |

## Response and integration notes

- Disabled academic or financial modules return `{ enabled: false }` and omit that module's restricted data. They do not block profile, branding or notification access.
- The response limits lecture collections to 20 per schedule bucket, pending assignments to 10, upcoming exams to 8, recent results to 5, and notifications to 5.
- Frontends should call the summary after institute selection, render module blocks independently, and use existing module APIs for detail views, filters and pagination.
- The announcements section should stay hidden while `available` is false. No frontend changes are in scope.

## Verification

| Check | Result |
| --- | --- |
| Focused Student Portal integration test, including dashboard retrieval | Passed: 1 file, 1 test |
| Typecheck | Passed |
| Lint | Passed |
| Build | Passed |
| Full backend test suite | 69/70 files and 226/227 tests passed; existing `tests/platform-plans.integration.test.ts:317` public catalog assertion failed (`publicMatch` undefined) |

The focused integration test ran against the existing local Supabase database and did not reset it. The initial sandboxed run could not access Docker; the permitted local-container run succeeded.
