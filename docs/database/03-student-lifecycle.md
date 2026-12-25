# Student Lifecycle Schema

**Version:** 1.0
**Status:** Approved logical schema
**Tables:** 10
**Business requirements:** [Student Lifecycle Domain](../domains/student-lifecycle.md)
**Standards:** [Database Standards](./STANDARDS.md)

## Conventions

- All columns are NOT NULL unless marked nullable.
- `PK`: Primary key.
- `FK`: Foreign key.
- `UQ`: Unique constraint.
- Entity IDs use the approved UUID generation mechanism.
- `created_at` and `updated_at` default to `now()`.
- Tenant-owned relationships use composite tenant-aware foreign keys.
- Status values use constrained TEXT.

## 1. student_auth

Global authentication identity for Student Portal users.

| Column            | Type        | Constraint / Default |
| ----------------- | ----------- | -------------------- |
| id                | UUID        | PK                   |
| login_code        | TEXT        | UQ                   |
| email             | TEXT        | Nullable, UQ         |
| phone             | TEXT        | Nullable, UQ         |
| password_hash     | TEXT        | Nullable             |
| pin_hash          | TEXT        | Nullable             |
| email_verified_at | TIMESTAMPTZ | Nullable             |
| phone_verified_at | TIMESTAMPTZ | Nullable             |
| status            | TEXT        | Default: pending     |
| last_login_at     | TIMESTAMPTZ | Nullable             |
| created_at        | TIMESTAMPTZ |                      |
| updated_at        | TIMESTAMPTZ |                      |

**Statuses:** `pending`, `active`, `disabled`.

**Constraints:**

- Login code must be globally unique.
- Email and phone must be normalized before persistence.
- Email and phone authentication requires verified ownership.
- Active accounts require an approved authentication credential.
- Never store plaintext passwords or PINs.
- PIN authentication requires approved additional security safeguards.
- Shared guardian contact information must not be used as a unique student identity.
- Institute-specific student codes and batch roll numbers require appropriate login context.
- Authentication identity must remain independent of institute-specific profiles.

**Relationships:**

- One authentication account to many institute-specific student profiles.
- One authentication account to many authentication sessions.

**Scope:** Global authentication entity.

## 2. student_auth_sessions

Persistent, revocable Student Portal authentication sessions.

| Column             | Type        | Constraint / Default |
| ------------------ | ----------- | -------------------- |
| id                 | UUID        | PK                   |
| auth_id            | UUID        | FK → student_auth.id |
| refresh_token_hash | TEXT        | UQ                   |
| ip_address         | INET        | Nullable             |
| user_agent         | TEXT        | Nullable             |
| created_at         | TIMESTAMPTZ |                      |
| last_used_at       | TIMESTAMPTZ | Default: now()       |
| expires_at         | TIMESTAMPTZ |                      |
| revoked_at         | TIMESTAMPTZ | Nullable             |

**Constraints:**

- `expires_at > created_at`.
- Store refresh-token hashes, never raw refresh tokens.
- Revoked and expired sessions cannot authorize refresh operations.
- Session validity must respect authentication account status.
- Student sessions must not authorize institute or platform administrative access.

**Indexes:**

- `(auth_id, expires_at)`
- `(expires_at)` for session cleanup.

**Scope:** Global authentication entity.

## 3. students

Persistent institute-specific student profiles.

| Column                   | Type        | Constraint / Default                |
| ------------------------ | ----------- | ----------------------------------- |
| id                       | UUID        | PK                                  |
| institute_id             | UUID        | FK → institutes.id                  |
| auth_id                  | UUID        | Nullable, FK → student_auth.id      |
| student_code             | TEXT        |                                     |
| first_name               | TEXT        |                                     |
| last_name                | TEXT        | Nullable                            |
| date_of_birth            | DATE        | Nullable                            |
| gender                   | TEXT        | Nullable                            |
| email                    | TEXT        | Nullable                            |
| phone                    | TEXT        | Nullable                            |
| photo_url                | TEXT        | Nullable                            |
| blood_group              | TEXT        | Nullable                            |
| address                  | TEXT        | Nullable                            |
| city                     | TEXT        | Nullable                            |
| state                    | TEXT        | Nullable                            |
| postal_code              | TEXT        | Nullable                            |
| guardian_details         | JSONB       | Default: []                         |
| education_details        | JSONB       | Default: {}                         |
| notification_preferences | JSONB       | Default: {}                         |
| notes                    | TEXT        | Nullable                            |
| status                   | TEXT        | Default: active                     |
| created_by               | UUID        | Nullable, FK → institute_members.id |
| created_at               | TIMESTAMPTZ |                                     |
| updated_at               | TIMESTAMPTZ |                                     |

**Statuses:** `active`, `inactive`, `archived`.

**Constraints:**

- UQ `(institute_id, id)`.
- UQ `(institute_id, student_code)`.
- UQ `(institute_id, auth_id)` for non-null authentication references.
- Date of birth must not be in the future.
- Authentication association is optional.
- Student contact information does not require global uniqueness.
- Authentication linking requires verified authorization.
- `created_by` must belong to the same institute when provided.
- JSONB fields require validated structures.

### Guardian details

Store guardian information directly within the student profile.

```json
[
  {
    "name": "Guardian Name",
    "relationship": "father",
    "phone": "+919XXXXXXXXX",
    "email": null,
    "occupation": null,
    "is_primary": true
  }
]
```

- Support multiple guardians.
- Allow at most one designated primary guardian.
- Guardian information does not represent independent authentication accounts.

### Education details

```json
{
  "school_name": null,
  "board": null,
  "qualification": null,
  "passing_year": null,
  "percentage": null
}
```

Structures above are illustrative contracts subject to approved validation requirements.

**Indexes:**

- `(auth_id)`
- `(institute_id, status)`
- `(institute_id, phone)`
- `(institute_id, email)`
- `(institute_id, created_at)`

**Relationships:**

- One institute to many student profiles.
- One student authentication account to many institute-specific profiles.
- One student to many enrollments.
- One student to many documents.

Do not store branch ownership, course, batch, roll number, fee balance or attendance percentage directly in this table.

## 4. student_enquiries

Student acquisition and admission enquiries.

| Column             | Type        | Constraint / Default                 |
| ------------------ | ----------- | ------------------------------------ |
| id                 | UUID        | PK                                   |
| institute_id       | UUID        | FK → institutes.id                   |
| branch_id          | UUID        | Nullable, FK → institute_branches.id |
| student_id         | UUID        | Nullable, FK → students.id           |
| enquiry_code       | TEXT        |                                      |
| student_name       | TEXT        |                                      |
| email              | TEXT        | Nullable                             |
| phone              | TEXT        | Nullable                             |
| guardian_name      | TEXT        | Nullable                             |
| guardian_phone     | TEXT        | Nullable                             |
| source             | TEXT        |                                      |
| source_details     | JSONB       | Default: {}                          |
| website_id         | UUID        | Nullable, institute-aware FK → institute_websites.id |
| website_attribution | JSONB      | Nullable, public website attribution allowlist |
| contact_consent_at | TIMESTAMPTZ | Nullable, server generated |
| privacy_acknowledged_at | TIMESTAMPTZ | Nullable, server generated |
| privacy_policy_reference | TEXT  | Nullable, SHA-256 reference to published website privacy configuration |
| assigned_member_id | UUID        | Nullable, FK → institute_members.id  |
| message            | TEXT        | Nullable                             |
| status             | TEXT        | Default: new                         |
| lost_reason        | TEXT        | Nullable                             |
| converted_at       | TIMESTAMPTZ | Nullable                             |
| created_by         | UUID        | Nullable, FK → institute_members.id  |
| created_at         | TIMESTAMPTZ |                                      |
| updated_at         | TIMESTAMPTZ |                                      |

**Statuses:** `new`, `contacted`, `interested`, `follow_up`, `converted`, `lost`.

**Proposed sources:** `walk_in`, `website`, `phone`, `referral`, `social_media`, `other`.

**Constraints:**

- UQ `(institute_id, id)`.
- UQ `(institute_id, enquiry_code)`.
- All tenant-owned references must belong to the same institute.
- Capture at least one usable contact method according to approved enquiry validation rules.
- Website submissions may have a null `created_by`.
- `lost_reason` is required when marked lost.
- Converted enquiries must reference the applicable student profile.
- Conversion must correspond to a valid admission.
- Assigned members must have appropriate enquiry and branch access.

**Indexes:**

- `(institute_id, status, created_at)`
- `(institute_id, branch_id, status)`
- `(institute_id, assigned_member_id, status)`
- `(institute_id, student_id)`
- `(institute_id, phone)`
- `(institute_id, source, created_at)`
- `(institute_id, website_id, created_at)` for website-linked enquiries

Enquiries may exist without student profiles or confirmed course interests.

Public website enquiries use this entity directly.

WEB-BE-09 requires all website metadata fields to be present together for a website-linked enquiry; non-website and historical records retain null values. The composite `(institute_id, website_id)` FK prevents cross-tenant website attribution.

## 5. student_enquiry_courses

Course interests associated with student enquiries.

| Column       | Type | Constraint                |
| ------------ | ---- | ------------------------- |
| institute_id | UUID | FK → institutes.id        |
| enquiry_id   | UUID | FK → student_enquiries.id |
| course_id    | UUID | FK → academic_courses.id  |

**Primary key:** `(enquiry_id, course_id)`.

**Constraints:**

- Enquiry and course must belong to the specified institute.
- Prevent duplicate course interests.
- Public website course selections must reference eligible published offerings.
- An enquiry may have multiple course interests or none.

**Indexes:**

- `(institute_id, enquiry_id)`
- `(institute_id, course_id)`

Course interest does not represent confirmed enrollment.

## 6. student_enquiry_followups

Counseling interactions and scheduled follow-up activities.

| Column           | Type        | Constraint / Default      |
| ---------------- | ----------- | ------------------------- |
| id               | UUID        | PK                        |
| institute_id     | UUID        | FK → institutes.id        |
| enquiry_id       | UUID        | FK → student_enquiries.id |
| member_id        | UUID        | FK → institute_members.id |
| interaction_type | TEXT        |                           |
| notes            | TEXT        | Nullable                  |
| outcome          | TEXT        | Nullable                  |
| followup_at      | TIMESTAMPTZ | Nullable                  |
| completed_at     | TIMESTAMPTZ | Nullable                  |
| status           | TEXT        | Default: pending          |
| created_at       | TIMESTAMPTZ |                           |
| updated_at       | TIMESTAMPTZ |                           |

**Proposed statuses:** `pending`, `completed`, `cancelled`.

**Proposed interaction types:** `call`, `meeting`, `email`, `message`, `note`, `other`.

**Constraints:**

- UQ `(institute_id, id)`.
- Enquiry and responsible member must belong to the same institute.
- Pending scheduled follow-ups require `followup_at`.
- Completed interactions require `completed_at`.
- Interaction history must remain available after subsequent follow-ups.
- Follow-up operations require applicable enquiry authorization.

**Indexes:**

- `(institute_id, enquiry_id, created_at)`
- `(institute_id, member_id, status, followup_at)`
- `(institute_id, status, followup_at)`

Upcoming follow-ups are derived from pending scheduled activities rather than duplicated in the enquiry record.

## 7. student_enrollments

Independent student participation in academic courses.

| Column              | Type        | Constraint / Default                |
| ------------------- | ----------- | ----------------------------------- |
| id                  | UUID        | PK                                  |
| institute_id        | UUID        | FK → institutes.id                  |
| student_id          | UUID        | FK → students.id                    |
| course_id           | UUID        | FK → academic_courses.id            |
| branch_id           | UUID        | FK → institute_branches.id          |
| session_id          | UUID        | Nullable, FK → academic_sessions.id |
| enquiry_id          | UUID        | Nullable, FK → student_enquiries.id |
| enrollment_code     | TEXT        |                                     |
| admission_date      | DATE        |                                     |
| start_date          | DATE        | Nullable                            |
| expected_end_date   | DATE        | Nullable                            |
| completed_at        | TIMESTAMPTZ | Nullable                            |
| cancelled_at        | TIMESTAMPTZ | Nullable                            |
| cancellation_reason | TEXT        | Nullable                            |
| status              | TEXT        | Default: active                     |
| notes               | TEXT        | Nullable                            |
| admitted_by         | UUID        | FK → institute_members.id           |
| created_at          | TIMESTAMPTZ |                                     |
| updated_at          | TIMESTAMPTZ |                                     |

**Statuses:** `active`, `on_hold`, `completed`, `cancelled`.

**Constraints:**

- UQ `(institute_id, id)`.
- UQ `(institute_id, enrollment_code)`.
- All related entities must belong to the same institute.
- Course must be available at the selected branch during admission.
- Expected end date cannot precede the start date when both exist.
- Completed enrollments require `completed_at`.
- Cancelled enrollments require `cancelled_at` and a cancellation reason.
- Enquiry association is optional.
- Associated enquiry and enrollment must correspond to the same student once converted.
- Multiple simultaneous course enrollments are permitted.
- Prevent accidental duplicate active enrollments according to approved eligibility rules.
- Every enrollment must have one logical fee agreement.

**Indexes:**

- `(institute_id, student_id, status)`
- `(institute_id, branch_id, status)`
- `(institute_id, course_id, status)`
- `(institute_id, session_id)`
- `(institute_id, enquiry_id)`
- `(institute_id, admission_date)`

**Relationships:**

- One student to many enrollments.
- One course to many enrollments.
- One enrollment to many historical batch assignments.
- One enrollment to exactly one logical fee agreement.
- One enquiry to zero or many resulting enrollments.

Do not store current batch identifiers, roll numbers, agreed fee amounts or payment statuses directly in this table.

Admission and enrollment use the same entity.

## 8. student_batch_assignments

Effective-dated batch participation and transfer history.

| Column        | Type        | Constraint / Default        |
| ------------- | ----------- | --------------------------- |
| id            | UUID        | PK                          |
| institute_id  | UUID        | FK → institutes.id          |
| enrollment_id | UUID        | FK → student_enrollments.id |
| batch_id      | UUID        | FK → academic_batches.id    |
| roll_number   | TEXT        | Nullable                    |
| start_date    | DATE        |                             |
| end_date      | DATE        | Nullable                    |
| change_reason | TEXT        | Nullable                    |
| assigned_by   | UUID        | FK → institute_members.id   |
| created_at    | TIMESTAMPTZ |                             |
| updated_at    | TIMESTAMPTZ |                             |

**Constraints:**

- UQ `(institute_id, id)`.
- Enrollment, batch and assigning member must belong to the same institute.
- Batch course must match the enrollment course.
- Batch branch must match the enrollment branch at assignment time.
- Historical assignments may reference a previous enrollment branch.
- End date cannot precede start date.
- Prevent overlapping effective assignments for the same enrollment.
- Allow at most one open-ended assignment per enrollment.
- Non-null roll numbers must be unique within the same batch for overlapping effective periods.
- Enforce configured batch capacity transactionally.
- Preserve previous assignments during transfers.
- Historical assignment references must remain valid after enrollment changes.

**Indexes:**

- `(institute_id, enrollment_id, start_date)`
- `(institute_id, batch_id, start_date, end_date)`
- `(institute_id, batch_id, roll_number)`
- Partial UQ `(enrollment_id)` WHERE `end_date IS NULL`.

The partial unique index does not independently prevent overlapping closed or future assignments. Apply appropriate temporal constraints or transactional validation.

Current batch membership derives from effective assignment dates.

Exact date-boundary semantics must be finalized before migration implementation.

## 9. student_documents

Private student document metadata and verification records.

| Column              | Type        | Constraint / Default                |
| ------------------- | ----------- | ----------------------------------- |
| id                  | UUID        | PK                                  |
| institute_id        | UUID        | FK → institutes.id                  |
| student_id          | UUID        | FK → students.id                    |
| file_id             | UUID        | FK → shared_files.id                |
| document_type       | TEXT        |                                     |
| name                | TEXT        |                                     |
| description         | TEXT        | Nullable                            |
| verification_status | TEXT        | Default: pending                    |
| verified_by         | UUID        | Nullable, FK → institute_members.id |
| verified_at         | TIMESTAMPTZ | Nullable                            |
| uploaded_by         | UUID        | FK → institute_members.id           |
| created_at          | TIMESTAMPTZ |                                     |
| updated_at          | TIMESTAMPTZ |                                     |

**Proposed verification statuses:** `pending`, `verified`, `rejected`.

**Constraints:**

- UQ `(institute_id, id)`.
- Student, file and responsible members must belong to the same institute.
- Referenced files must be eligible private files.
- Completed verification decisions require the responsible member and verification timestamp.
- Document access requires authorization for the applicable student resource.
- Document deletion must respect file references and retention requirements.

**Indexes:**

- `(institute_id, student_id)`
- `(institute_id, student_id, document_type)`
- `(institute_id, verification_status)`
- `(institute_id, file_id)`

Actual file content is managed through shared file infrastructure.

Do not store binary document content or permanent public document URLs.

## 10. student_id_cards

Institute-wide issued card identifiers linked to persistent student profiles.

| Column            | Type        | Constraint / Default                  |
| ----------------- | ----------- | ------------------------------------- |
| id                | UUID        | PK                                    |
| institute_id      | UUID        | FK → institutes.id                    |
| student_id        | UUID        | FK → students.id                      |
| card_token        | TEXT        | Unique within institute, never reused |
| source            | TEXT        | `studentconnect` or `external`         |
| status            | TEXT        | Default: active                       |
| issued_at         | TIMESTAMPTZ | Default: now()                        |
| issued_by         | UUID        | FK → institute_members.id             |
| revoked_at        | TIMESTAMPTZ | Nullable                              |
| revoked_by        | UUID        | Nullable, FK → institute_members.id   |
| revocation_reason | TEXT        | Nullable                              |

**Statuses:** `active`, `revoked`.

**Constraints:**

- Tenant-aware foreign keys ensure the student and responsible members belong to the same institute.
- `(institute_id, card_token)` remains unique across active and revoked records; revoked identifiers cannot be reused.
- A partial unique index permits at most one active card per student in an institute.
- Generated card tokens use an unpredictable StudentConnect prefix plus a database-generated UUID. Existing institute identifiers are stored exactly as supplied.
- Card mutations use an authenticated transaction RPC; authenticated direct writes are revoked.
- Archiving a student revokes the active card in the same transaction. Inactive students cannot resolve scanned identifiers.
- Replacement revokes the current card before issuing a new one atomically. Batch transfers and enrollment completion do not change card state.
- Cards are institute-wide and are not tied to an enrollment or branch. Cards have no mandatory expiry initially.

**Indexes:**

- Unique `(institute_id, card_token)`.
- Partial unique `(institute_id, student_id)` WHERE `status = 'active'`.
- `(institute_id, student_id, issued_at DESC)` for card history.

## 11. Relationship Summary

| Parent              | Child                     | Cardinality               |
| ------------------- | ------------------------- | ------------------------- |
| student_auth        | student_auth_sessions     | 1:N                       |
| student_auth        | students                  | 1:N, optional association |
| institutes          | students                  | 1:N                       |
| institutes          | student_enquiries         | 1:N                       |
| students            | student_enquiries         | 1:N, optional             |
| student_enquiries   | academic_courses          | M:N                       |
| student_enquiries   | student_enquiry_followups | 1:N                       |
| student_enquiries   | student_enrollments       | 1:N, optional             |
| students            | student_enrollments       | 1:N                       |
| academic_courses    | student_enrollments       | 1:N                       |
| institute_branches  | student_enrollments       | 1:N                       |
| academic_sessions   | student_enrollments       | 1:N, optional             |
| student_enrollments | student_batch_assignments | 1:N historical            |
| academic_batches    | student_batch_assignments | 1:N                       |
| student_enrollments | student_fee_agreements    | 1:1                       |
| students            | student_documents         | 1:N                       |
| students            | student_id_cards          | 1:N historical            |
| shared_files        | student_documents         | 1:N                       |

## 12. Transactional Invariants

### Admission

Atomically establish:

- New student profile or verified reuse of an existing profile.
- Student enrollment.
- Student fee agreement.
- Applicable installment schedule.
- Initial batch assignment when requested.
- Enquiry conversion when applicable.
- Required audit records and business events.

Admission must not require initial payment or portal activation.

The one-agreement-per-enrollment requirement must be enforced through the admission transaction and applicable database protections.

### Enquiry conversion

- Validate enquiry ownership and conversion eligibility.
- Reuse the applicable student profile.
- Prevent duplicate admissions caused by repeated conversion requests.
- Preserve enquiry history and course interests.
- Apply the approved multi-course conversion policy.

### Student identity linking

- Verify authorization to link the global authentication identity.
- Prevent duplicate institute-specific associations.
- Never merge student identities solely using matching contact information.
- Preserve authentication and profile separation.

### Batch assignment and transfer

- Validate course, branch and applicable session compatibility.
- Validate configured capacity.
- Serialize concurrent operations affecting batch occupancy.
- Close the previous assignment when transferring.
- Create the new assignment without overlapping effective periods.
- Update current enrollment branch when applicable.
- Preserve historical attendance, examination and financial relationships.
- Record the relevant audit event.

### Enrollment lifecycle

- Validate authorized status transitions.
- Reconcile effective batch participation according to approved policies.
- Preserve financial obligations and transaction history.
- Preserve historical academic records.
- Do not automatically delete student profiles or authentication identities.

## 13. Tenant Isolation

Tenant-owned entities:

- students
- student_enquiries
- student_enquiry_courses
- student_enquiry_followups
- student_enrollments
- student_batch_assignments
- student_documents
- student_id_cards

Global authentication entities:

- student_auth
- student_auth_sessions

**Access requirements:**

- Apply tenant-aware composite foreign keys and applicable RLS policies.
- Institute members access student profiles through authorized institute and branch relationships.
- Branch-restricted staff cannot access unrelated enrollment, financial or academic records.
- Student Portal access is restricted to profiles linked to the verified student identity.
- Institutes cannot search unrelated global authentication identities.
- Public enquiry endpoints must resolve trusted institute context and cannot expose registered student data.
- Private student documents require resource-level authorization.

## 14. Migration Dependency Order

Requires:

- Foundation schema.
- Academic structure schema.
- Shared file infrastructure before student document creation.

Within this domain:

1. `student_auth`
2. `student_auth_sessions`
3. `students`
4. `student_enquiries`
5. `student_enquiry_courses`
6. `student_enquiry_followups`
7. `student_enrollments`
8. `student_batch_assignments`
9. `student_documents`

Finance schema must be available before implementing the complete admission workflow.

Migration order follows actual dependencies rather than document numbering.

## 15. Pending Implementation Decisions

- Student authentication provider and credential implementation.
- Password and PIN activation, verification and recovery.
- Global student login code generation.
- Final enquiry source and interaction type values.
- Partial conversion of multi-course enquiries.
- Duplicate active enrollment detection rules.
- Enrollment and batch lifecycle transition policies.
- Effective batch assignment date-boundary semantics.
- Roll number reuse and temporal uniqueness enforcement.
- Historical branch attribution before initial batch assignment.
- Academic session compatibility rules.
- Student profile duplicate detection and correction.
- Document rejection reasons and retention policies.
- Profile photo storage and access mechanism.
- Final guardian and education JSONB validation contracts.
- Exact admission idempotency mechanism.

Resolve applicable pending decisions before implementing affected migrations or operations.
