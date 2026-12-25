# WEB-BE-03 — Public Content Profiles

Routes are institute-authenticated under `/v1/institutes/:instituteId/website`. Lists and details require `website.content.read`; normal PUT/DELETE requires `website.content.manage`, active subscription and `website.enabled`. Profile IDs in URLs identify operational records. The server resolves website and institute from authenticated context.

## Courses

- `GET /courses?search=&limit=50&offset=0` lists operational courses and whether a website profile exists. It exposes operational name, description, duration, status, branch-availability type and the website marketing profile; never returns `base_fee`.
- `GET /courses/:courseId` returns the same allowlisted detail or `COURSE_NOT_FOUND`.
- `PUT /courses/:courseId` upserts a full marketing profile. Slug is optional and suggested from course name; price mode is `hidden`, `starting_from` or `fixed`. Hidden requires null price, other modes require an independent nonnegative marketing price. New profiles are hidden.
- `DELETE /courses/:courseId?expected_revision=N` removes only the website profile. If draft sections reference it, returns `409 PROFILE_REFERENCED_BY_DRAFT`. Successful removal increments the website draft revision.

Example PUT body:

```json
{
  "slug": "algebra-foundations",
  "short_description": "Build strong algebra skills.",
  "description": "A structured algebra course.",
  "eligibility": "Open to enrolled learners.",
  "highlights": [{ "title": "Small groups", "description": "Guided instruction." }],
  "cover_asset_id": null,
  "price_display_mode": "hidden",
  "display_price": null,
  "seo": {},
  "is_visible": false,
  "display_order": 0
}
```

## Faculty

- `GET /faculty` and `GET /faculty/:professorId` expose allowlisted professor fields and website profile state.
- `PUT /faculty/:professorId` upserts public fields. Consent actor and timestamp are never accepted from the caller. `consent_action: "confirm"` records confirmation using server time and current member; caller needs `website.consent.manage` as well as profile-management access. Visibility requires active professor status and current consent.
- `DELETE /faculty/:professorId/consent` withdraws approval using `website.consent.manage` without subscription gating. It immediately hides the profile. Renewal requires explicit confirmation through PUT.
- `DELETE /faculty/:professorId?expected_revision=N` soft-removes the website profile and preserves consent history; it increments draft revision. Selected profile references must first be removed from draft configuration.

## Branches

- `GET /branches`, `GET /branches/:branchId` return allowlisted branch identity/address/status and website profile state.
- `PUT /branches/:branchId` upserts public description/contact, hours, map URL, visibility and ordering. New profiles are hidden. Hours use weekday keys and `{ "closed": false, "open": "09:00", "close": "17:00" }`; closed days require null times. Only HTTP(S) map URLs are accepted.
- `DELETE /branches/:branchId?expected_revision=N` removes the website profile only, never the operational branch. Draft references must be cleared first.

Course cover, faculty photo and branch cover asset IDs are validated against the current website, compatible classification and available private file. Faculty photo use still requires explicit faculty consent. Inactive/archived operational records cannot be made visible. Errors use `WEBSITE_NOT_CONFIGURED` (404), `*_NOT_FOUND` (404), `*_INVALID` (400), `*_CONFLICT` (409), `PROFILE_REFERENCED_BY_DRAFT` (409), `SUBSCRIPTION_REQUIRED` (403), `ENTITLEMENT_DISABLED` (403), and `PERMISSION_DENIED` (403).
