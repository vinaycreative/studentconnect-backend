# SUB-QA-06C — Shared Isolated Cross-Application Lifecycle Verification

- **Status:** PARTIAL. A shared isolated runtime and synthetic owner/institute were established, and one authenticated CRM trial/website setup path was exercised. Required Student Portal, expiry, restoration, paid, suspension, and isolation scenarios were not completed.
- **Scope:** Execution and evidence only. No application runtime code, schema, or production configuration was changed.
- **Date:** 2027-01-02.

## A. Executive summary

The earlier shared-fixture blocker was resolved enough to establish a dedicated backend at `http://127.0.0.1:4010/v1`, plus isolated CRM, Student Portal, and Website processes at ports 3101–3103. A verified owner activated a synthetic institute, received an active 30-day trial, signed into the CRM, created one student, and created a draft website. The browser confirmed the CRM trial presentation and synthetic student record.

Overall status is **PARTIAL**. No valid student portal account/session or published site was established. No expired/restored/paid subscription fixture or lifecycle transition was run. Website active/503/restored response behavior, private preview, and broad tenant isolation remain unverified. Two CRM UI/data presentation issues were observed and require separate corrective tasks. Milestone 07 is not complete.

## B. Environment configuration

| Component | Repository / identity | Isolated origin and evidence |
|---|---|---|
| Backend | `/Users/vinay/Workspace/vinaycreative/Student-Connect/studentconnect-backend` | `http://127.0.0.1:4010/v1`; `/health` and `/v1/plans` returned 200. Process used isolated Supabase API `127.0.0.1:55321` and PostgreSQL `127.0.0.1:55322`, project marker `studentconnect-backend-integration`; provider credentials blank. |
| CRM | `/Users/vinay/Workspace/vinaycreative/Student-Connect/studentconnect-crm` | `http://127.0.0.1:3101`, process API origin `http://127.0.0.1:4010/v1`; owner login and authenticated institute UI were observed. |
| Student Portal | `/Users/vinay/Workspace/vinaycreative/Student-Connect/studentconnect-student` | `http://127.0.0.1:3102`, process API origin `http://127.0.0.1:4010/v1`; root returned 200, but no authenticated student session or API-backed student view was verified. |
| Public Website | `/Users/vinay/Workspace/vinaycreative/Student-Connect/studentconnect-website` | `http://127.0.0.1:3103`, process backend origin `http://127.0.0.1:4010/v1`, host base `localtest.me`; synthetic hostname returned 404 because the site remained a draft. |

Existing development applications and normal Supabase ports 54321/54322 were preserved. The temporary Next applications used detached temporary worktrees because the existing app worktrees already held their development locks. No environment file was overwritten. The isolated stack itself was pre-existing and left running.

Synthetic institute: `9ad70b27-3b85-44bd-96a4-171cf2dbb5d7`, named `SUB-QA-06C Synthetic Institute mydvt1d94c8b93`. Owner account was activated through local Mailpit and signed in through the CRM. The backend reported an active trial ending 2027-02-01, with effective full access and business operations enabled. A synthetic student profile was created via CRM and is visible in its student detail page. No staff account, student credentials, academic/finance fixtures, notification, published page, or public enquiry fixture was prepared.

## C. Cross-application lifecycle matrix

| Scenario | Backend | CRM | Student Portal | Public Website | Expected / actual evidence | Status |
|---|---|---|---|---|---|---|
| Active trial | Authenticated owner current-subscription response showed active trial, full access, and business operations enabled. Trial length is 30 days. | Owner authenticated; subscription screen showed trial dates and entitled operations. A subscription overview card showed a schema validation error for `usage.access_mode`. | No student session; not exercised. | Draft only; public hostname returned 404. | Active trial is confirmed only for backend + CRM. | PARTIAL |
| Trial expiry | Not transitioned. | Existing owner browser session was not exercised after expiry. | Not exercised. | No published website to suspend. | Must transition the same isolated subscription and refresh existing sessions. | BLOCKED |
| Restoration | Not transitioned. | Not exercised. | Not exercised. | Not exercised. | No historical records or publication restoration check. | BLOCKED |
| Active paid / expired paid | Not exercised. | Not exercised. | Not exercised. | Not exercised. | No synthetic paid lifecycle fixture. | NOT RUN |
| Cancellation with remaining access | Not exercised. | Not exercised. | Not exercised. | Not exercised. | No fixture. | NOT RUN |
| Missing subscription / entitlement override | Not exercised. | Not exercised. | Not exercised. | Not exercised. | No fixture. | NOT RUN |
| Unpublished site after restoration | Not exercised as a lifecycle transition. | Draft creation confirmed. | Not applicable. | Draft hostname returned 404; no restoration transition. | Unpublished behavior remains distinct from suspension. | PARTIAL |
| Disabled Student Portal / website entitlement | Not exercised. | Not exercised. | Not exercised. | Not exercised. | No fixture. | NOT RUN |
| Revoked membership / institute switching / cross-institute access | Not exercised. | One owner context loaded for one institute. | Not exercised. | One draft host was tried. | Cross-tenant authorization and hostname isolation were not tested. | NOT RUN |

## D. Browser and HTTP evidence

- CRM at `http://127.0.0.1:3101`: synthetic owner login succeeded; dashboard and `/students` were authenticated. The subscription screen showed the active trial, dates, and full business operations. The student directory showed `QA06C Student` (`STU-DE2EA385`) and a “Student profile created” confirmation. The student detail screen showed the synthetic email and phone. Browser screenshots were observed during the session but were not saved as repository artifacts.
- CRM’s subscription overview card rendered this schema error: `invalid_value` at `data.usage.access_mode`, accepting `full`, `read_only`, or `denied`. Other visible trial information rendered. This does not establish a successful subscription overview contract.
- CRM student directory simultaneously displayed `Students 0 / 100` while showing one created student and “1 student in this institute.” This count mismatch needs separate investigation.
- Student Portal root returned HTTP 200, but only its unauthenticated shell was checked. No student authentication, academic records, restriction notices, or mutation controls were verified.
- Website process root returned HTTP 404 when sent the synthetic tenant hostname. CRM had created the website in Draft / Not publicly available state. No public content, page, or enquiry submission was tested.
- Isolated backend health and plan catalog returned HTTP 200. The public plan catalog contained four plans. No production-mode website build or HTTP 503 suspension response was tested.

## E. Authorization and privacy

Owner login and a single institute context were exercised in CRM. No staff/student login, institute switching, revoked membership, cross-institute resource request, restricted mutation rejection, private preview, or student/public privacy response inspection was completed. Source contracts and historical automated tests are not live cross-app evidence.

## F. Website availability

The synthetic website was created as a draft and was not publicly available. Its hostname returned **404**. This is not evidence of active published-site HTTP 200, suspension HTTP 503, `WEBSITE_TEMPORARILY_UNAVAILABLE`, no-store headers, nested route protection, enquiry rejection, cache invalidation, or restoration. No DNS or deployed CDN checks were performed.

## G. Data preservation

Normal development database before/after row-count comparison was identical. Read-only PostgreSQL transactions reported:

| Dataset | Before | After |
|---|---:|---:|
| Commercial plans / versions / entitlements | 4 / 4 / 148 | 4 / 4 / 148 |
| Subscriptions / trial claims / overrides | 2 / 2 / 0 | 2 / 2 / 0 |
| Institutes / branches / memberships | 12,730 / 15,744 / 19,342 | 12,730 / 15,744 / 19,342 |
| Students / shared files / communication credit ledger | 6,391 / 560 / 104 | 6,391 / 560 / 104 |
| Institute websites / website domains | 375 / 74 | 375 / 74 |

All mutations made during this task were synthetic and confined to the isolated database; pre-existing integration data was left in place. The synthetic institute was not expired/restored, so preservation across those transitions is unverified. No normal development subscription or record was changed.

## H. Confirmed defects and corrective tasks

1. **CRM — subscription overview response schema mismatch (medium).** Reproduction: authenticate the synthetic owner, open CRM `Settings → Subscription`, and inspect the owner subscription overview card. The card rejects `data.usage.access_mode` because its validator only accepts `full`, `read_only`, or `denied`; the screen otherwise shows an active trial. Assign a CRM contract-alignment task to inspect the actual response and schema, then verify active/read-only states. No files changed here.
2. **CRM — student usage count mismatch (medium).** Reproduction: create one synthetic student via `/students`; the list reports one record while the usage badge remains `0 / 100`. Assign a CRM/backend contract investigation to compare the usage endpoint with the student record count. No files changed here.
3. **Public Website — draft hostname behavior is not a confirmed defect.** The host returned 404 while the CRM explicitly showed Draft / Not publicly available. A published or suspended host was not available to test.

## I. Files changed

Documentation only: this report and `docs/STATE.md` / `docs/CHANGELOG.md` in the backend, CRM, Student Portal, and Public Website repositories. No application source, database schema, or normal development data changed.

## J. Remaining limitations

- Valid shared owner and student sessions across all apps, staff access, a published site, and academic/financial/public-content fixtures remain missing.
- Expiry/restoration, paid lifecycle, cancellation, overrides, missing subscription, disabled entitlements, membership revocation, institute switching, cross-institute authorization, quota boundaries, and communication/storage allowance behavior were not run.
- Website production-mode status/cache behavior, nested routes, enquiry rejection, private preview, custom hostname, CDN, DNS, and deployed behavior remain unverified.
- Current browser evidence was not persisted to screenshot files. No app source changed, so no new lint, typecheck, build, or test runs were required. Historical SUB-QA-06A and SUB-QA-06B results remain historical evidence only.

## K. Final readiness

The previously missing shared cross-application lifecycle verification is **not complete**. SUB-QA-06C is **PARTIAL**, and SUB-QA-06D final milestone closure should not begin until authenticated Student Portal and published Website fixtures exist and the required expiry/restoration plus representative paid lifecycle checks are completed. Production CDN/DNS verification remains a separate deployment prerequisite.
