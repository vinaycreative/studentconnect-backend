# Student Achievements & Public Topper Showcase (BE-19)

CRM routes are under `/v1/institutes/:instituteId`. Institute auth, active subscription, `academic.enabled`, RBAC and applicable branch scope are required. Public institute identifiers use the existing slug/code resolver convention.

## CRM APIs

| Method | Path | Purpose |
|---|---|---|
| POST | `/academic-exams/:examId/achievements/generate` | Idempotently generate top-three achievements from current finalized rankings and eligible confirmed/distributed awards |
| GET | `/student-achievements` | Paginated/filterable achievement history |
| GET | `/student-achievements/:achievementId` | Achievement detail and consent status |
| GET | `/students/:studentId/achievements` | Student achievement history |
| GET | `/academic-exams/:examId/toppers` | Top-three achievement history for an exam |
| POST | `/student-achievements/:achievementId/approve` | Approve a verified record |
| POST | `/student-achievements/:achievementId/publish` | Publish approved fields with active consent, optional headline, featured order and date window |
| POST | `/student-achievements/:achievementId/unpublish` | Revoke public display |
| PATCH | `/student-achievements/:achievementId/feature` | Set featured ordering for a published record |
| POST | `/student-achievements/:achievementId/guardian-consent` | Record verified guardian consent for a minor/unknown-age profile |
| POST | `/student-achievements/:achievementId/guardian-consent/withdraw` | Withdraw guardian consent and unpublish |

Publish fields are allowlisted: `name`, `exam`, `rank`, `marks`, `percentage`, `achievement_date`, `course`, `batch`, `reward`, `headline`, and `photo`. `photo` currently returns `409 PUBLIC_PHOTO_STORAGE_UNAVAILABLE`; photo URLs are never published. Guardian evidence must be a verified, private, available `achievement_public_consent` document.

## Student APIs

Under `/v1/student`: `GET /achievements`, `GET /achievements/:achievementId`, `POST /achievements/:achievementId/consent`, and `DELETE /achievements/:achievementId/consent`. History spans only institute memberships that currently satisfy student academic context; detail and consent grant verify record ownership and context. Consent withdrawal uses the ownership-checked RPC without requiring active institute access, so a restricted student can withdraw consent. Student projections expose no other student's identifiers or internal administrative fields.

Student rankings and awards are exposed under the selected institute:

- `GET /v1/student/institutes/:instituteId/exams/:examId/rankings?scope_type=&scope_id=&limit=&offset=` returns the student's current finalized rank by applicable scope. The full leaderboard is included only for `full_leaderboard` visibility and returns names and approved score/rank fields without student IDs, codes, photos or contact details. Practice exams and unpublished results are excluded.
- `GET /v1/student/institutes/:instituteId/rewards?limit=&offset=` returns the student's award history, reward details, ranking/exam context and existing award status dates. It does not initiate distribution or hide historical cancelled awards.

## Public APIs

- `GET /v1/public/institutes/:identifier/achievements?exam_id=&limit=&offset=`
- `GET /v1/public/institutes/:identifier/achievements/featured?exam_id=&limit=&offset=`

Public responses include only consented allowlisted display snapshots from currently valid finalized rankings, with publication windows and rank/result state checked at read time. Responses are rate limited and `Cache-Control: no-store`.

## Dependencies and limits

Practice exams are excluded. Online achievements require official published result rows and finalized rankings; BE-16 online attempt integration remains pending. Custom-domain institute resolution and revocable public media access await their shared infrastructure. See [BE-19 feature notes](../features/be-19-student-achievements-topper-showcase.md).
