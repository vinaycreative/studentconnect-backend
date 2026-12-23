# WEB-BE-05 — Website Achievements, Testimonials & Marketing API

All routes below are under `/v1/institutes/:instituteId/website` and require institute authentication and context. No anonymous delivery endpoints are added.

## Eligible achievements

`GET /achievements/eligible` requires `website.content.read` and `academic.achievements.read`. It returns only same-institute achievements eligible for future website selection. Internal entries require approved/published BE-19 state, a finalized ranking whose exam results are published, and active consent for required achievement fields. External entries require explicit verification and approval; if tied to a student they also require active name/title consent from the student or guardian under the BE-19 age rule. The endpoint exists because the existing academic collection includes records that are verified or approved but not necessarily safe for marketing selection.

Configuration sections of type `achievements` accept stable achievement UUIDs in `achievement_ids`; save validates every reference again. Selection does not publish an achievement or alter its academic state.

## Testimonials

`GET /testimonials` requires `website.content.read` and returns draft items and revision.

`POST /testimonials`, `PATCH /testimonials/:testimonialId`, and `DELETE /testimonials/:testimonialId?expected_revision=N` require `website.content.manage`, active subscription and `website.enabled`. Mutations require the expected draft revision. New items start hidden. Author types are `student` and `parent`; text is plain text, rating is optional integer 1–5, photo references must be eligible owned `website_assets`, and no external photo URL is accepted.

`POST /testimonials/:testimonialId/consent` requires `website.consent.manage`, active subscription and `website.enabled`. It records server actor/time and confirms the current author/text/course/rating/photo content. A content change invalidates that event and hides the item; confirmation must be repeated before visibility is restored.

`DELETE /testimonials/:testimonialId/consent` requires `website.consent.manage` and a reason. It is allowed without active subscription, hides the draft item, and persists withdrawal even if the item was removed. Restoring an old visible config cannot restore consent. Server-managed consent metadata in configuration input is ignored and canonicalized from the event history.

## Marketing configuration

Schema v2 supports optional statistics with fixed icon keys, about/vision/mission/teaching approach/facility text, and up to 20 privacy sections with plain text bodies (maximum 3000 characters each). Values remain in `institute_websites.draft_config` and are protected by the configuration revision RPC. Website draft save requires `website.manage` plus `website.content.manage`, active subscription and `website.enabled`.

## Photo delivery

No testimonial, achievement or student photo public endpoint is enabled. WEB-BE-06/08 must add delivery-time consent and asset revocation checks before any public rendering.
