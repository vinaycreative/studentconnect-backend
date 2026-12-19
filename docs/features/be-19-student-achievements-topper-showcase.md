# BE-19 — Student Achievements & Public Topper Showcase

- **Status:** Implemented locally on `feat/be16-examination-attempt-engine`, per user direction. See `docs/api/academic-achievements.md`.
- **Source of truth:** BE-18 finalized ranking entries and confirmed/distributed reward awards. Practice examinations are excluded.
- **Public media:** Student photos remain private because `students.photo_url` is an untyped URL and no storage adapter can issue revocable, object-scoped access. No photo field is returned publicly.

## Architecture

- One tenant-owned `student_achievements` entity represents exam rank recognition and reward recognition; it points to the authoritative ranking entry and (for reward recognition) its existing reward award.
- Generated rows are verified by their finalized ranking source and private by default. A single lifecycle status tracks `verified`, `approved`, `published`, `unpublished`, and `invalidated`.
- Re-finalizing a BE-18 ranking invalidates achievements from the superseded snapshot. New snapshot achievements are separate records and require fresh approval and consent.
- `student_achievement_consents` stores a per-achievement grant, authorized party, permitted display fields, evidence reference, and withdrawal. For profiles under 18 or with unknown date of birth, staff-recorded guardian consent requires a verified private consent document.
- `student_achievement_events` preserves lifecycle transitions and invalidation reasons. Public output uses a sanitized display snapshot and never returns internal IDs or private profile fields.
- Public APIs resolve institutes using the existing slug/code identifier convention used by public enquiries. Custom-domain resolution remains with the future established website resolver.

## Supported behavior

- Generate rank 1–3 recognition from current finalized ranking snapshots, including batch, branch and institute scopes; shared ranks retain shared positions.
- Generate reward recognition only for confirmed or distributed BE-18 awards.
- Make generation idempotent and transactional. Practice exams and superseded rankings cannot generate public recognition.
- Keep approval, consent, and publication separate. Publication requires a current finalized rank, approval, active consent covering every requested field, and valid publication bounds.
- Consent withdrawal unpublishes immediately. Ranking supersession and exam cancellation invalidate recognition without altering award history.
- Featured status, display ordering and optional publication windows are attributes of an achievement; there is no separate CMS or showcase catalog.

## Known limitations

- Public photo delivery is disabled until an approved storage adapter and private object signing/revocation flow exist. Externally hosted `photo_url` values are never copied into public display data.
- Guardian consent is recorded by authorized staff against a verified private student document; guardian self-service is unavailable because guardian accounts do not exist.
- Student self-service routes use existing `requireStudentAuth`; account issuance and end-to-end student login remain BE-16 dependencies.
- Ranking snapshots do not contain subject-level scores; achievements use only the authoritative aggregate ranking entry.
- Online achievements work only when an online competitive exam has official published result rows and a finalized BE-18 ranking. Online attempt score integration remains a BE-16 dependency.

## Verification

Verified locally: migrations applied without reset; BE-12 exam-results integration suite (3 tests) passes, including BE-19 generation, reward recognition, guardian evidence, publication allowlist, featured results and consent withdrawal. Typecheck, production build and lint pass. No remote database operation was performed.
