# WEB-BE-03 — Public Course, Faculty & Branch Profiles

**Status:** Complete. Committed on `feat/web-be-03-public-content-profiles` and fast-forwarded into `feat/websites` at `655c3e7`.

Migration `20261223120003_web_be_03_public_content_profiles.sql` adds exactly `website_courses`, `website_faculty` and `website_branches`; `20261223120004` retains faculty consent evidence on removal; `20261223120005` scopes consent withdrawal through a permission-checked RPC. Same-institute composite FKs tie each website profile to `institute_websites` and its existing operational record. Existing academic, professor, employee and branch records remain unchanged. Nullable asset UUIDs intentionally await WEB-BE-04 and reject non-null values in APIs.

Course profile slugs are website-local. Marketing price is independent of operational course fees. Course availability continues to derive from existing academic branch availability. Course and branch profiles default hidden. Inactive/archived courses, professors and branches cannot be made visible; public eligibility can also be recalculated from operational state later.

Faculty fields are allowlisted. Confirmation and withdrawal timestamps/actors are server-managed. Visible faculty requires current approval. Withdrawal hides the profile and is allowed to an authorized consent manager without active subscription gating. Explicit renewed confirmation is needed to restore visibility. Faculty removal soft-removes the profile while retaining consent data.

Course/faculty/branch selections in WEB-BE-02 configuration now reference website profile IDs. Updates verify profiles are on the current website and visible; faculty also needs current consent. Profile removal uses `remove_website_profile`, which locks the website, rejects if a draft section still selects the profile, then removes/soft-removes the row and increments draft revision atomically. Stale profile removals return a conflict. Published snapshots are never changed.

APIs and examples are in [`docs/api/website-content-profiles.md`](../api/website-content-profiles.md). Local Supabase integration coverage verifies concurrent upserts, hidden fee omission, consent withdrawal and retention, selection validation, stale/reference deletion conflicts, revision increments and operational record preservation. Unit coverage validates marketing pricing, slug rules, faculty inputs, branch hours and safe map URLs. Public delivery remains out of scope; future delivery must recheck current operational eligibility and consent.

## Verification

- Local migrations `20261223120003`–`20261223120005` applied without resetting the database.
- Focused website tests: 4 files / 18 tests passed (WEB-BE-01, WEB-BE-02 and WEB-BE-03).
- Typecheck, lint and production build passed.
- Full backend suite: 74 files / 245 tests passed.
- No migration reset, production database operation or `dev` merge was performed.
- Both `feat/web-be-03-public-content-profiles` and `feat/websites` are pushed and clean.
