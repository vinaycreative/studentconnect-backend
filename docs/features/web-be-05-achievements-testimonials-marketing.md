# WEB-BE-05 — Achievements, Testimonials & Marketing Content

**Status:** Complete locally on `feat/web-be-05-achievements-testimonials`, based on `feat/websites`.

## Scope and decisions

- Reuse BE-19 `student_achievements` and its existing consent records. Internal achievements still require a finalized, published ranking and active field-scoped consent. External awards use the same lifecycle after explicit institute verification; they do not create fake internal exams. Student-linked external awards require the applicable student or guardian consent. A verified external award without a student reference can be approved and published as institute-sourced content.
- Extend the achievement source model in migrations `20261223120009`–`20261223120011`; retain `website_assets` and `institute_websites.draft_config` for website references and marketing content.
- Store testimonials, manual statistics, about/mission/facility content, and privacy policy sections in schema v2 draft config. Testimonial content does not get a separate content table.
- Persist testimonial consent transitions in append-only `website_testimonial_consent_events`. This is required because draft JSON can be replaced or restored at an old revision, which would otherwise restore stale consent and visibility. Content edits invalidate matching consent and hide the testimonial. Withdrawal stays effective after removal and after draft replacement.
- A database trigger requires the versioned configuration RPC for `draft_config` writes, preventing direct row updates from skipping consent canonicalization.
- Testimonial photos can reference eligible website assets for editor storage, but are not publicly deliverable. Achievement and student profile photos remain blocked until revocable public delivery checks exist.
- Achievement selection endpoint is intentionally narrow: `GET /achievements/eligible` returns only current institute achievements satisfying approval, result publication and consent rules for the future website editor.

## Verification

| Acceptance area | Evidence | Status |
| --- | --- | --- |
| Achievement extension and tenant integrity | Migrations `20261223120009`–`20261223120011`, applied to local Supabase | Verified |
| External verification, approval and consent gate | `tests/web-be-05-content.integration.test.ts` | Verified |
| Testimonial revision, consent, invalidation, removal and withdrawal | `tests/web-be-05-content.integration.test.ts` | Verified |
| Marketing configuration validation | `tests/web-be-02-website-configuration.unit.test.ts` | Verified |
| Full suite and static checks | 77 files / 253 tests; typecheck, lint and build pass | Verified |

API details: [`docs/api/website-achievements-testimonials.md`](../api/website-achievements-testimonials.md).
