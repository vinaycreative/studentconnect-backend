# Foundation Domain

**Version:** 1.0
**Status:** Approved business requirements
**Database:** `../database/01-foundation.md`

## Purpose

Manage institute workspaces, authentication, branches, memberships, authorization, employees and professors.

## 1. Institute Management

- Each institute is an independent customer tenant.
- An institute has one primary owner and at least one active default branch.
- An account may own or manage multiple institutes.
- Each institute maintains independent branding, contact information, settings, membership, permissions and operational configuration.
- Subscription coverage and entitlements derive from the institute's primary owner global authentication account (`institute_auth`), while employees, professors and other members do not require independent subscriptions.
- Support self-service and assisted onboarding.
- Ownership transfer requires an authorized operation and an eligible recipient within the same institute.
- The primary owner must have an active membership and authentication account.
- Institute suspension or subscription expiry must not automatically delete operational data.

### Onboarding

Institute onboarding establishes the institute, owner membership, default branch and required initial configuration as one atomic business operation.

Subscription initialization follows the applicable platform onboarding policy.

## 2. Branch Management

- An institute may operate multiple branches.
- Single-branch institutes use the same underlying architecture without unnecessary branch-switching UI.
- Only one branch may be designated as the default.
- An institute must retain at least one active default branch.
- Courses, subjects, academic sessions and student profiles are institute-level resources.
- Batches, classrooms and applicable operational activities are branch-scoped.
- Course availability and pricing may differ between branches.
- Historical records must retain their original operational context.

Branch access must not be confused with tenant ownership.

## 3. Authentication

Maintain three independent authentication boundaries:

| Boundary  | Users                                            |
| --------- | ------------------------------------------------ |
| Institute | Owners, administrators, employees and professors |
| Student   | Registered students                              |
| Platform  | Internal StudentConnect team                     |

### Institute authentication

- Email or mobile-based login with password.
- One authentication account may have memberships in multiple institutes.
- Workspace selection requires an authorized active membership.
- Revoking one membership must not disable access to unrelated institutes.

### Student authentication

- A global student identity may link to independent institute-specific student profiles.
- Portal activation is optional and independent of admission.
- Support approved login identifiers with password or securely controlled PIN authentication.
- Institute-specific student codes and roll numbers require appropriate context when used for login.
- Shared guardian contact information must not incorrectly identify multiple students as one authentication account.
- Linking existing student identities requires verified authorization.
- Institutes cannot search unrelated global student accounts.

### Platform authentication

- Restricted to authorized internal team members.
- No public registration.
- Mandatory multi-factor authentication.

All authentication boundaries require independent credential and session validation, revocable sessions and secure activation and recovery.

Exact credential, token, recovery and PIN security mechanisms remain protected technical decisions.

## 4. Institute Membership

Membership represents a person's relationship with an institute.

- Common personal and contact information belongs to the institute membership.
- Membership is independent of authentication, employment and teaching responsibilities.
- A member may exist without a login account.
- A member may have multiple roles.
- The same authentication account may have independent memberships across institutes.
- Membership deactivation removes access to the relevant institute without deleting historical business records.

Authentication contact details and institute-specific business contact information serve different purposes.

## 5. Roles and Permissions

- Maintain a common institute permission catalog.
- Institutes manage configurable roles using available permissions.
- Support predefined roles and custom roles.
- Suggested defaults: Administrator, Receptionist, Accountant, Counselor and Professor.
- A member may hold multiple roles; permissions are additive within authorized scope.
- Institute ownership is independent of role assignment.
- The owner has access to subscribed institute capabilities.
- Administrators and delegated members cannot grant authority beyond their permitted scope.
- Protect ownership, role assignment and permission changes against privilege escalation.

Subscription entitlements define available product capabilities. Permissions define which operations a person may perform.

Both restrictions must be enforced.

## 6. Branch Access

Institute members support two branch access modes:

- All branches.
- Selected branches.

Owners have institute-wide access. Administrators receive all-branch access by default. Other authorized members receive the appropriate delegated scope.

All-branch access includes newly created branches. Selected-branch access does not automatically expand.

Members with multiple authorized branches may switch between them or use an authorized consolidated view.

Branch-specific write operations require explicit valid branch context.

Academic teaching assignments do not automatically grant administrative branch access.

## 7. Employee Management

Employees represent employment relationships with an institute.

- Maintain employee codes, designations, employment types and employment dates.
- Reuse common personal information from institute membership.
- Employees may exist without CRM access.
- Employment status and application access are independent.
- Preserve relevant employment history.
- An employee may also hold a professor profile.

Employee attendance, leave management and salary administration are extended features.

## 8. Professor Management

Professors represent academic teaching relationships.

- Maintain professor codes, qualifications, teaching experience and professional information.
- Reuse common personal information from institute membership.
- A professor may be an employee, owner or external visiting faculty member.
- Employment is not a prerequisite for teaching.
- Professors may teach multiple subjects and batches.
- Teaching assignments are independent of administrative roles and branch permissions.
- Professor academic assignments are defined by the academic structure domain.

## 9. Business Invariants

- One primary owner per institute.
- At least one active default branch per institute.
- An authenticated person has at most one membership within the same institute.
- Employee and professor profiles are independent but share their corresponding membership.
- Deactivating employment or teaching responsibilities must not implicitly delete membership.
- Authentication alone does not authorize access to an institute.
- Branch access does not authorize access to unrelated branches.
- Subscription entitlements cannot be bypassed through ownership or role assignment.
- Ownership, membership, permission and access changes must be auditable.
- Cross-tenant access and relationships are prohibited.

## 10. Dependencies

- Platform: onboarding, subscription status and entitlements.
- Academic structure: professor subject and batch assignments.
- Student lifecycle: institute-specific student profiles.
- Shared infrastructure: files, auditing and reliable business events.

## 11. Pending Decisions

- Authentication provider and credential implementation.
- Student PIN safeguards and account recovery.
- Account invitation and activation mechanisms.
- Exact onboarding and subscription initialization sequence.
- Detailed ownership transfer and delegation safeguards.

Do not infer unresolved security or commercial policies from previous implementation code.
