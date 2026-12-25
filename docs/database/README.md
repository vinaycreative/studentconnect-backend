# StudentConnect Database Architecture

**Version:** 1.0
**Status:** Approved logical architecture
**Database:** PostgreSQL
**Tenancy:** Shared database and shared schema
**Logical table count:** 88

## 1. Documentation

Read [Database Standards](./STANDARDS.md) before designing or modifying database structures.

Load only the schema specifications relevant to the active task and its dependencies.

Milestone closure migrations `20261204140000` and `20261204150000` preserve the existing schema and RPC architecture. The four `list_filtered_*` RPCs return an `id = NULL` metadata row with the filtered `total_count` for empty pages; repositories discard that row. Snapshot usage is permission-filtered, authenticated branch/employee/professor column writes are revoked, and institute profile writes enforce subscription eligibility in a trigger. Catalog regressions live in `supabase/tests/milestone_01_security.sql`.

| Specification                                                | Business Domain                                                                | Tables |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------ | -----: |
| [01-foundation.md](./01-foundation.md)                       | [Foundation](../domains/foundation.md)                                         |     12 |
| [02-academic-structure.md](./02-academic-structure.md)       | [Academic Structure](../domains/academic-structure.md)                         |      9 |
| [03-student-lifecycle.md](./03-student-lifecycle.md)         | [Student Lifecycle](../domains/student-lifecycle.md)                           |     10 |
| [04-finance.md](./04-finance.md)                             | [Finance](../domains/finance.md)                                               |      8 |
| [05-academic-operations.md](./05-academic-operations.md)     | [Academic Operations](../domains/academic-operations.md)                       |     14 |
| [06-communication-website.md](./06-communication-website.md) | [Communication](../domains/communication.md), [Website](../domains/website.md) |      8 |
| [07-platform.md](./07-platform.md)                           | [Platform](../domains/platform.md)                                             |     25 |
| [08-institute-attendance.md](./08-institute-attendance.md)   | [Institute Attendance](../domains/institute-attendance.md)                    |      2 |
| **Total**                                                    |                                                                                | **88** |

## 2. Master Table Directory

### Foundation — 12 tables

- `institute_auth`
- `institute_auth_sessions`
- `institutes`
- `institute_branches`
- `institute_members`
- `institute_employees`
- `institute_professors`
- `institute_permissions`
- `institute_roles`
- `institute_role_permissions`
- `institute_member_roles`
- `institute_member_branches`

### Academic Structure — 9 tables

- `academic_sessions`
- `academic_courses`
- `academic_course_branches`
- `academic_subjects`
- `academic_course_subjects`
- `academic_batches`
- `academic_professor_subjects`
- `academic_professor_batch_assignments`
- `institute_classrooms`

### Student Lifecycle — 10 tables

- `student_auth`
- `student_auth_sessions`
- `students`
- `student_enquiries`
- `student_enquiry_courses`
- `student_enquiry_followups`
- `student_enrollments`
- `student_batch_assignments`
- `student_documents`
- `student_id_cards`

### Finance — 8 tables

- `student_fee_agreements`
- `student_fee_installments`
- `student_fee_payments`
- `student_fee_payment_allocations`
- `student_fee_adjustments`
- `student_fee_refunds`
- `student_fee_receipts`
- `institute_expenses`

### Academic Operations — 14 tables

**Scheduling**

- `academic_timetables`
- `academic_lectures`
- `academic_holidays`

**Attendance**

- `academic_attendance_sessions`
- `academic_student_attendance`

**Learning**

- `academic_materials`
- `academic_material_targets`
- `academic_assignments`
- `academic_assignment_targets`
- `academic_student_assignment_submissions`

**Examinations**

- `academic_exams`
- `academic_exam_subjects`
- `academic_exam_batches`
- `academic_student_exam_results`

### Communication & Website — 13 tables

**Communication**

- `institute_announcements`
- `institute_announcement_targets`
- `institute_notifications`
- `institute_notification_deliveries`

**Website**

- `institute_websites`
- `website_courses`
- `website_faculty`
- `website_branches`
- `website_assets`
- `website_domains` (custom hostname claims; WEB-BE-07)
- `website_content_revocations` (durable emergency suppression; WEB-BE-06)
- `website_testimonial_consent_events` (consent history; WEB-BE-05)
- `website_preview_sessions` (hashed one-use tickets and restricted preview credentials; WEB-BE-13)

### Platform & Shared Infrastructure — 25 tables

**Authentication and Authorization**

- `platform_auth`
- `platform_auth_sessions`
- `platform_roles`
- `platform_permissions`
- `platform_role_permissions`
- `platform_auth_roles`

**Plans and Subscriptions**

- `platform_plans`
- `platform_plan_versions`
- `platform_features`
- `platform_plan_entitlements`
- `platform_subscriptions`
- `platform_subscription_overrides`

**SaaS Billing**

- `platform_subscription_invoices`
- `platform_subscription_payments`
- `platform_subscription_payment_allocations`
- `platform_subscription_refunds`

**Customer Management and Support**

- `platform_customer_notes`
- `platform_support_tickets`
- `platform_support_messages`
- `platform_support_access_grants`

**Audit**

- `platform_audit_logs`
- `institute_audit_logs`

**Shared Infrastructure**

- `shared_files`
- `shared_outbox_events`
- `shared_background_jobs`

## 3. Domain Dependencies

| Domain              | Principal Dependencies                                          |
| ------------------- | --------------------------------------------------------------- |
| Foundation          | Platform onboarding policy and required shared infrastructure   |
| Academic Structure  | Foundation                                                      |
| Student Lifecycle   | Foundation, Academic Structure, Finance, Files                  |
| Finance             | Foundation, Academic Structure, Student Lifecycle, Files        |
| Academic Operations | Foundation, Academic Structure, Student Lifecycle, Files        |
| Communication       | Foundation, Student Lifecycle, Finance, Academic Operations     |
| Website             | Foundation, Academic Structure, Student Lifecycle, Files        |
| Platform            | Foundation, operational usage sources and shared infrastructure |

Business dependencies do not necessarily represent direct foreign-key dependencies.

Migration order must follow actual foreign-key dependencies rather than document numbering. Circular relationships require staged constraint creation or other approved integrity mechanisms.

Shared infrastructure and essential platform capabilities may be implemented before their full business domains.

## 4. Core Data Relationships

- Institute → Branches, Members, Students, Courses, Subscriptions.
- Institute Auth → Institute Memberships.
- Institute Member → Employee and/or Professor profiles.
- Institute Member → Roles and Branch access.
- Institute Role → Permissions.
- Course → Subjects and available Branches.
- Branch + Course → Batches.
- Professor → Subject expertise and Batch assignments.
- Student Auth → Institute-specific Student profiles.
- Student → Enrollments.
- Enrollment → Historical Batch assignments.
- Enrollment → Fee agreement.
- Fee Agreement → Installments, Payments and Adjustments.
- Payment → Allocations, Refunds and Receipts.
- Timetable → Lecture occurrences.
- Attendance Session → Individual attendance records.
- Assignment → Student submissions.
- Examination → Papers and participating Batches.
- Examination Paper → Student results.
- Announcement → Audience targets and recipient Notifications.
- Notification → External delivery records.
- Website → Domains, Pages and Blog posts.
- Plan → Plan versions.
- Plan Version → Feature entitlements.
- Institute → Historical subscription periods.
- Subscription → Overrides and Invoices.
- Subscription Payment → Invoice allocations and Refunds.

Exact cardinalities, constraints and lifecycle rules belong to the relevant schema specifications.

## 5. Context Loading

| Task                       | Relevant Context                                                                   |
| -------------------------- | ---------------------------------------------------------------------------------- |
| Authentication or tenancy  | Foundation schema, security decisions and applicable authentication specifications |
| Institute onboarding       | Foundation, applicable Platform requirements                                       |
| Course or batch management | Academic Structure                                                                 |
| Admissions                 | Student Lifecycle, Academic Structure, Finance                                     |
| Fee collection             | Finance and relevant enrollment relationships                                      |
| Attendance                 | Academic Operations and historical Batch assignments                               |
| Examinations               | Academic Operations and historical Enrollment participation                        |
| Notifications              | Communication and originating business domain                                      |
| Website publishing         | Website, approved academic content and Files                                       |
| Subscription management    | Platform                                                                           |
| File access                | Shared infrastructure and owning business domain                                   |

Read additional specifications only when the operation affects their relationships, invariants or authorization boundaries.

## 6. Schema Evolution

Before proposing a database change:

- Locate the authoritative business domain and existing table ownership.
- Read applicable database standards and schema specifications.
- Inspect existing migrations and dependent modules.
- Check whether the requirement can be satisfied without introducing duplicate data or entities.
- Identify integrity, security, migration and compatibility impacts.
- Obtain approval for structural changes.
- Update the authoritative documentation and relevant decisions.
- Implement and verify the migration.

## 7. Implementation Status

This directory defines the intended logical database architecture.

It does not establish that tables, migrations, constraints or RLS policies have been implemented or verified.

The 85-table directory is the approved logical baseline, not a requirement to create every table immediately.

Deferred capabilities and unresolved technical decisions may affect the final physical schema.

Actual implementation progress belongs in `../STATE.md`, feature specifications and executable migrations.

Previous database implementations are superseded and must not be treated as architectural authority.
