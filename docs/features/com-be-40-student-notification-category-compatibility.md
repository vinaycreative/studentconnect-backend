# COM-BE-40 — Student Notification Category Compatibility Fix

## Result

The Student Portal API now treats `installment_reminder_due` as the canonical Fee Reminder category. Both stored `fee_installment_reminder` and `installment_reminder_due` values match the canonical filter and the legacy `fee_installment_reminder` filter. List responses normalize `category` to `installment_reminder_due` while preserving the database `notification_type` and event key. List and unread-count filtering share the same resolver; all other categories keep exact-match behavior. No schema, historical rows, producers, event identifiers, or frontend code changed.

## Regression coverage

- Unit coverage verifies both stored variants normalize to the canonical response category, both accepted filter names resolve to the same stored type set, and unrelated payment categories remain exact.
- Student authentication integration coverage adds controlled legacy, canonical, cross-institute, cross-student and payment rows. It asserts canonical and legacy list filters, canonical response categories, unfiltered visibility, unread-count parity, read-state filtering, unrelated category behavior, and institute/student scoping.

## Verification

| Check | Result |
| --- | --- |
| Full unit suite | PASS — 63 files, 333 tests |
| Focused communication and category unit suites | PASS — 3 files, 10 tests |
| Lint | PASS — `npm run lint` |
| Typecheck | PASS — `npm run typecheck` |
| Production build | PASS — `npm run build` |
| Local authenticated route integration suite | BLOCKED — 2 passed, 2 failed before reaching notification assertions. Both failures are existing fixture setup conflicts: institute setup returns HTTP 409 where the helper expects 200. No Supabase reset was run. |
| Authenticated browser/live workflow | NOT RUN — automated local integration did not reach the notification workflow; no separate browser verification was performed. |

The integration run does not establish a failure in the category implementation. Route-level database assertions remain unverified until the existing setup conflict can be resolved in an authorized local test environment.
