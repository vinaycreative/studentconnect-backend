# Project Understanding — StudentConnect

**Version:** 1.0
**Status:** Product and logical database architecture approved.

## Product

StudentConnect is a multi-tenant SaaS ERP platform for coaching institutes, tuition classes and educational training centers.

It centralizes institute administration, admissions, student management, academic operations, fee collection, communication and public websites.

Initial target market: Maharashtra, India, followed by nationwide expansion.

## Objectives

- Simplify institute administration and reduce manual work.
- Centralize student, academic and financial operations.
- Provide students with an independent digital experience.
- Help institutes establish a professional online presence.
- Support multiple institutes through shared, scalable infrastructure.

## Applications

| Application       | Responsibility                                 |
| ----------------- | ---------------------------------------------- |
| Institute CRM     | Institute administration and operations        |
| Student Portal    | Student academic and financial information     |
| Institute Website | Public websites, CMS, SEO and enquiries        |
| Platform Admin    | Internal SaaS administration                   |
| Backend API       | Centralized business logic and data management |

Applications are shared across customers. No separate application deployment is required per institute.

## Users

- Platform administrators, sales, support and finance teams.
- Institute owners and administrators.
- Employees, professors, receptionists, counselors and accountants.
- Students, prospective students, guardians and website visitors.

## Business and Trust Model

- Each institute represents an independent tenant with one primary owner and at least one branch.
- One account can access multiple institutes through authorized memberships.
- Branch access is controlled independently through permissions and assignments.
- Platform, institute and student authentication are separate boundaries.
- Students maintain institute-specific profiles linked optionally to a global authentication identity.
- Authentication, authorization and subscription entitlements are independent.
- Employee and professor profiles have separate business lifecycles.
- Tenant isolation is enforced through backend authorization, database policies and tenant-aware constraints.

## Business Modules

| Module                          | Scope                                                        |
| ------------------------------- | ------------------------------------------------------------ |
| Institute Management            | Onboarding, branches, branding and settings                  |
| Access Management               | Authentication, memberships, roles and permissions           |
| Employee & Professor Management | Staff profiles and teaching assignments                      |
| Academic Structure              | Sessions, courses, subjects, batches and classrooms          |
| Student Enquiries               | Lead capture, counseling and follow-ups                      |
| Student Lifecycle               | Profiles, admissions, enrollments and transfers              |
| Finance                         | Fees, installments, payments, receipts, refunds and expenses |
| Scheduling                      | Timetables, lectures and holidays                            |
| Attendance                      | Daily and lecture-based attendance                           |
| Learning                        | Study materials, assignments and submissions                 |
| Examinations                    | Scheduling, marks, results and performance                   |
| Communication                   | In-app notifications, announcements, email, SMS, WhatsApp, reminders and delivery history (Milestone 06; provider and commercial defaults pending final confirmation) |
| Student Portal                  | Student-facing academic and financial access                 |
| Website                         | Templates, CMS, domains, SEO and public enquiries            |
| Reports                         | Operational dashboards, reports and exports                  |
| SaaS Administration             | Customers, subscriptions, billing and support                |

Detailed business requirements are maintained in `docs/domains/`.

## Core Business Boundaries

- One persistent student profile per institute supports multiple course enrollments.
- Course enrollment, batch participation and financial obligations are independent.
- Admission does not require initial payment or portal activation.
- StudentConnect records externally collected student payments; it does not process them.
- Financial and academic history must be preserved.
- Public websites expose only explicitly approved content.
- SaaS billing remains independent of institute finance.
- Subscription expiry must not automatically delete customer records.

## Initial Non-Goals

- Student online payment processing.
- Full accounting, payroll or HRMS.
- Independent guardian accounts and native mobile applications.
- Advanced online exams, question banks and automatic grading.
- Biometric attendance and native video hosting.
- Unrestricted drag-and-drop website builders.
- Microservices and premature database sharding.

## Technology

- Node.js, TypeScript and Express 5 modular monolith.
- Supabase PostgreSQL with shared-schema multi-tenancy.
- Zod, Pino, Vitest and Supertest.
- Next.js frontend applications.
- Object storage for files and media.
- Linear for project execution and task tracking.

Authentication provider and unresolved infrastructure decisions require explicit approval.

## Development Context

- `ARCHITECTURE.md`: Technical standards and module conventions.
- `AI_RULES.md`: Agent implementation rules.
- `WORKFLOW.md`: Development and verification workflow.
- `DECISIONS.md`: Approved architecture decisions.
- `STATE.md`: Current implementation checkpoint.
- `domains/`: Detailed business requirements.
- `database/`: Database standards and domain schemas.
- `features/`: Task-specific implementation contracts.

Load only the documentation relevant to the active task.

The previous business implementation is superseded. All new implementation must follow the approved domain requirements and database specifications.

This document defines product intent, not implementation status.
