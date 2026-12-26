# Foundation Schema

**Version:** 1.1
**Status:** Approved logical schema
**Tables:** 13
**Business requirements:** [Foundation Domain](../domains/foundation.md)
**Standards:** [Database Standards](./STANDARDS.md)

## Conventions

- All columns are NOT NULL unless marked nullable.
- `PK`: Primary key.
- `FK`: Foreign key.
- `UQ`: Unique constraint.
- Entity IDs use the approved UUID generation mechanism.
- `created_at` and `updated_at` default to `now()` where present.
- Tenant-owned relationships use composite tenant-aware foreign keys.
- Mutable timestamps follow the common update mechanism.
- Status values use constrained TEXT.

## 1. institute_auth

Global authentication identity for institute CRM users.

| Column                      | Type        | Constraint / Default       |
| --------------------------- | ----------- | -------------------------- |
| id                          | UUID        | PK                         |
| email                       | TEXT        | Nullable, UQ               |
| phone                       | TEXT        | Nullable, UQ               |
| password_hash               | TEXT        | Nullable while `pending`   |
| email_verified_at           | TIMESTAMPTZ | Nullable                   |
| phone_verified_at           | TIMESTAMPTZ | Nullable                   |
| activation_token_hash       | TEXT        | Nullable, UQ when non-null |
| activation_token_expires_at | TIMESTAMPTZ | Nullable                   |
| activation_sent_at          | TIMESTAMPTZ | Nullable                   |
| status                      | TEXT        | Default: pending           |
| last_login_at               | TIMESTAMPTZ | Nullable                   |
| created_at                  | TIMESTAMPTZ |                            |
| updated_at                  | TIMESTAMPTZ |                            |

**Statuses:** `pending`, `active`, `disabled`.

**Constraints:**

- At least one email or phone must be present.
- Email and phone must be normalized before persistence.
- `password_hash` is required whenever `status = 'active'`, and non-empty when present.
- `activation_token_hash` and `activation_token_expires_at` must both be null or both be set; store only token hashes.
- Login identifiers must be verified before authentication through that identifier.
- Authentication credentials must never contain plaintext passwords.
- No institute, branch, role or personal profile attributes.

**Relationships:**

- One authentication account to many institute memberships.
- One authentication account to many authentication sessions.

**Scope:** Global authentication entity.

## 2. institute_auth_sessions

Persistent, revocable institute authentication sessions.

| Column             | Type        | Constraint / Default   |
| ------------------ | ----------- | ---------------------- |
| id                 | UUID        | PK                     |
| auth_id            | UUID        | FK → institute_auth.id |
| refresh_token_hash | TEXT        | UQ                     |
| ip_address         | INET        | Nullable               |
| user_agent         | TEXT        | Nullable               |
| created_at         | TIMESTAMPTZ |                        |
| last_used_at       | TIMESTAMPTZ | Default: now()         |
| expires_at         | TIMESTAMPTZ |                        |
| revoked_at         | TIMESTAMPTZ | Nullable               |

**Constraints:**

- `expires_at > created_at`.
- Store refresh-token hashes, never raw refresh tokens.
- Revoked and expired sessions cannot authorize refresh operations.
- Session validity must respect authentication account status.

**Indexes:**

- `(auth_id, expires_at)`
- `(expires_at)` for session cleanup.

**Scope:** Global authentication entity.

## 3. institutes

Root tenant and authoritative customer entity.

| Column          | Type        | Constraint / Default      |
| --------------- | ----------- | ------------------------- |
| id              | UUID        | PK                        |
| owner_member_id | UUID        | FK → institute_members.id |
| code            | TEXT        | UQ                        |
| slug            | TEXT        | UQ                        |
| name            | TEXT        |                           |
| legal_name      | TEXT        | Nullable                  |
| description     | TEXT        | Nullable                  |
| email           | TEXT        | Nullable                  |
| phone           | TEXT        | Nullable                  |
| gstin           | TEXT        | Nullable                  |
| address         | TEXT        | Nullable                  |
| city            | TEXT        | Nullable                  |
| state           | TEXT        | Nullable                  |
| postal_code     | TEXT        | Nullable                  |
| country_code    | TEXT        | Default: IN               |
| timezone        | TEXT        | Default: Asia/Kolkata     |
| currency        | TEXT        | Default: INR              |
| branding        | JSONB       | Default: {}               |
| settings        | JSONB       | Default: {}               |
| status          | TEXT        | Default: pending          |
| created_at      | TIMESTAMPTZ |                           |
| updated_at      | TIMESTAMPTZ |                           |

**Statuses:** `pending`, `active`, `suspended`, `deactivated`.

**Constraints:**

- `code` and normalized `slug` must be globally unique.
- Owner membership must belong to the same institute.
- Owner membership must be active and linked to an eligible authentication account.
- An institute must retain one primary owner.
- Branding and settings require validated JSONB structures.
- Currency and timezone must contain valid supported identifiers.

**Tenant-aware ownership FK:**

`(id, owner_member_id)` → `institute_members(institute_id, id)`.

The circular institute-owner relationship requires staged constraint creation and a deferred foreign key or equivalent approved transactional mechanism.

**Settings responsibilities:**

- Institute configuration.
- Communication preferences and reminder policies.
- Applicable onboarding configuration.

**Indexes:**

- `(status)`
- `(created_at)`

## 4. institute_branches

Operational branches belonging to an institute.

| Column       | Type        | Constraint / Default |
| ------------ | ----------- | -------------------- |
| id           | UUID        | PK                   |
| institute_id | UUID        | FK → institutes.id   |
| code         | TEXT        |                      |
| name         | TEXT        |                      |
| email        | TEXT        | Nullable             |
| phone        | TEXT        | Nullable             |
| address      | TEXT        | Nullable             |
| city         | TEXT        | Nullable             |
| state        | TEXT        | Nullable             |
| postal_code  | TEXT        | Nullable             |
| is_default   | BOOLEAN     | Default: false       |
| status       | TEXT        | Default: active      |
| created_at   | TIMESTAMPTZ |                      |
| updated_at   | TIMESTAMPTZ |                      |

**Statuses:** `active`, `inactive`, `archived`.

**Constraints:**

- UQ `(institute_id, id)`.
- UQ `(institute_id, code)`.
- Partial UQ `(institute_id)` WHERE `is_default = true`.
- A default branch must be active.
- Every institute must retain at least one active default branch through transactional enforcement.
- Prevent deactivation of the default branch without assigning an eligible replacement.

**Indexes:**

- `(institute_id, status)`

## 5. institute_members

Common institute-specific personal profile and membership.

| Column                   | Type        | Constraint / Default             |
| ------------------------ | ----------- | -------------------------------- |
| id                       | UUID        | PK                               |
| institute_id             | UUID        | FK → institutes.id               |
| auth_id                  | UUID        | Nullable, FK → institute_auth.id |
| first_name               | TEXT        |                                  |
| last_name                | TEXT        | Nullable                         |
| email                    | TEXT        | Nullable                         |
| phone                    | TEXT        | Nullable                         |
| avatar_url               | TEXT        | Nullable                         |
| date_of_birth            | DATE        | Nullable                         |
| gender                   | TEXT        | Nullable                         |
| address                  | TEXT        | Nullable                         |
| branch_access_type       | TEXT        | Default: selected                |
| notification_preferences | JSONB       | Default: {}                      |
| status                   | TEXT        | Default: active                  |
| created_at               | TIMESTAMPTZ |                                  |
| updated_at               | TIMESTAMPTZ |                                  |

**Statuses:** `active`, `inactive`, `archived`.

**Branch access types:** `all`, `selected`.

**Constraints:**

- UQ `(institute_id, id)`.
- UQ `(institute_id, auth_id)` for non-null authentication references.
- Members may exist without authentication accounts.
- Personal contact details are independent of authentication identifiers.
- Owner membership cannot be deactivated until ownership is transferred.
- Notification preferences require validated JSONB structures.

**Relationships:**

- One institute to many members.
- One authentication account to many memberships across institutes.
- One member to zero or one employee profile.
- One member to zero or one professor profile.
- One member to many invitations.
- One member to many roles and authorized branches.

**Indexes:**

- `(auth_id)`
- `(institute_id, status)`

## 6. institute_employees

Employment-specific profile associated with an institute member.

| Column          | Type        | Constraint / Default      |
| --------------- | ----------- | ------------------------- |
| id              | UUID        | PK                        |
| institute_id    | UUID        | FK → institutes.id        |
| member_id       | UUID        | FK → institute_members.id |
| employee_code   | TEXT        |                           |
| designation     | TEXT        |                           |
| employment_type | TEXT        |                           |
| joining_date    | DATE        | Nullable                  |
| leaving_date    | DATE        | Nullable                  |
| status          | TEXT        | Default: active           |
| created_at      | TIMESTAMPTZ |                           |
| updated_at      | TIMESTAMPTZ |                           |

**Statuses:** `active`, `inactive`, `terminated`, `archived`.

**Employment types:** `full_time`, `part_time`, `contract`, `temporary`.

**Constraints:**

- UQ `(institute_id, id)`.
- UQ `(institute_id, member_id)`.
- UQ `(institute_id, employee_code)`.
- Leaving date cannot precede joining date when both exist.
- Member must belong to the same institute.

**Indexes:**

- `(institute_id, status)`

Personal information remains in `institute_members`.

Employment status does not independently determine authentication access or teaching responsibilities.

## 7. institute_professors

Academic teaching profile associated with an institute member.

| Column                     | Type        | Constraint / Default      |
| -------------------------- | ----------- | ------------------------- |
| id                         | UUID        | PK                        |
| institute_id               | UUID        | FK → institutes.id        |
| member_id                  | UUID        | FK → institute_members.id |
| professor_code             | TEXT        |                           |
| qualifications             | TEXT        | Nullable                  |
| teaching_experience_months | INTEGER     | Nullable                  |
| bio                        | TEXT        | Nullable                  |
| status                     | TEXT        | Default: active           |
| created_at                 | TIMESTAMPTZ |                           |
| updated_at                 | TIMESTAMPTZ |                           |

**Statuses:** `active`, `inactive`, `archived`.

**Constraints:**

- UQ `(institute_id, id)`.
- UQ `(institute_id, member_id)`.
- UQ `(institute_id, professor_code)`.
- Teaching experience must be nonnegative when provided.
- Member must belong to the same institute.

**Relationships:**

- Professor subject expertise → `academic_professor_subjects`.
- Professor batch assignments → `academic_professor_batch_assignments`.

**Indexes:**

- `(institute_id, status)`

Professors do not require employee profiles. Employment and teaching responsibilities remain independent.

## 8. institute_permissions

Global catalog of available institute permissions.

| Column      | Type | Constraint / Default |
| ----------- | ---- | -------------------- |
| id          | UUID | PK                   |
| key         | TEXT | UQ                   |
| module      | TEXT |                      |
| description | TEXT | Nullable             |

**Permission key convention:** `<module>.<action>`.

Examples:

- `students.read`
- `students.create`
- `students.update`
- `fees.collect`
- `fees.refund`
- `attendance.mark`
- `examinations.publish`
- `members.manage`
- `roles.manage`

Permission keys are stable application identifiers.

Institutes may assign available permissions to roles but cannot independently introduce arbitrary backend capabilities.

**Indexes:**

- `(module)`

**Scope:** Global permission catalog.

## 9. institute_roles

Institute-specific configurable authorization roles.

| Column       | Type        | Constraint / Default |
| ------------ | ----------- | -------------------- |
| id           | UUID        | PK                   |
| institute_id | UUID        | FK → institutes.id   |
| name         | TEXT        |                      |
| description  | TEXT        | Nullable             |
| system_key   | TEXT        | Nullable             |
| status       | TEXT        | Default: active      |
| created_at   | TIMESTAMPTZ |                      |
| updated_at   | TIMESTAMPTZ |                      |

**Statuses:** `active`, `inactive`, `archived`.

**Constraints:**

- UQ `(institute_id, id)`.
- UQ `(institute_id, name)` using the approved normalized name comparison.
- UQ `(institute_id, system_key)` for non-null system keys.

**Suggested predefined roles:**

- Administrator.
- Receptionist.
- Accountant.
- Counselor.
- Professor.

Custom roles may have a null `system_key`.

Institute ownership is determined exclusively through `institutes.owner_member_id`, not an Owner role.

**Indexes:**

- `(institute_id, status)`

## 10. institute_role_permissions

Many-to-many relationship between institute roles and available permissions.

| Column        | Type | Constraint                    |
| ------------- | ---- | ----------------------------- |
| institute_id  | UUID | FK → institutes.id            |
| role_id       | UUID | FK → institute_roles.id       |
| permission_id | UUID | FK → institute_permissions.id |

**Primary key:** `(role_id, permission_id)`.

**Constraints:**

- Role must belong to the specified institute.
- Permission must exist in the global permission catalog.
- Prevent duplicate permission assignments.

**Indexes:**

- `(institute_id, role_id)`
- `(permission_id)`

Permission assignment changes require appropriate authorization and audit history.

## 11. institute_member_roles

Many-to-many relationship between institute members and roles.

| Column       | Type | Constraint                |
| ------------ | ---- | ------------------------- |
| institute_id | UUID | FK → institutes.id        |
| member_id    | UUID | FK → institute_members.id |
| role_id      | UUID | FK → institute_roles.id   |

**Primary key:** `(member_id, role_id)`.

**Constraints:**

- Member and role must belong to the specified institute.
- Prevent duplicate role assignments.
- Only active, applicable roles contribute effective permissions.
- Role assignments must not enable privilege escalation.

**Indexes:**

- `(institute_id, member_id)`
- `(institute_id, role_id)`

Effective permissions derive from the union of applicable assigned role permissions.

## 12. institute_member_branches

Explicit branch access assignments for institute members.

| Column       | Type | Constraint                 |
| ------------ | ---- | -------------------------- |
| institute_id | UUID | FK → institutes.id         |
| member_id    | UUID | FK → institute_members.id  |
| branch_id    | UUID | FK → institute_branches.id |

**Primary key:** `(member_id, branch_id)`.

**Constraints:**

- Member and branch must belong to the specified institute.
- Prevent duplicate branch assignments.
- Selected branch access derives from these relationships.
- All-branch access derives from `institute_members.branch_access_type`.
- Teaching assignments do not implicitly create branch authorization.

**Indexes:**

- `(institute_id, member_id)`
- `(institute_id, branch_id)`

- `institute_members` → `institute_member_invitations` (1:N)

## 13. institute_member_invitations

Per-institute CRM access invitations for eligible institute members.

| Column               | Type        | Constraint / Default                                                |
| -------------------- | ----------- | ------------------------------------------------------------------- |
| id                   | UUID        | PK                                                                  |
| institute_id         | UUID        | FK → institutes.id                                                  |
| member_id            | UUID        | FK → institute_members.id                                           |
| email                | TEXT        | Normalized lowercase                                                |
| token_hash           | TEXT        | Nullable, UQ when non-null                                          |
| status               | TEXT        | Default: pending (`pending`, `accepted`, `revoked`, `expired`)      |
| invited_by_member_id | UUID        | FK → institute_members.id                                           |
| sent_at              | TIMESTAMPTZ | Default: now()                                                      |
| expires_at           | TIMESTAMPTZ |                                                                     |
| accepted_at          | TIMESTAMPTZ | Nullable                                                            |
| accepted_auth_id     | UUID        | Nullable, FK → institute_auth.id                                    |
| revoked_at           | TIMESTAMPTZ | Nullable                                                            |
| revoked_by_member_id | UUID        | Nullable, FK → institute_members.id                                 |
| created_at           | TIMESTAMPTZ |                                                                     |
| updated_at           | TIMESTAMPTZ |                                                                     |

**Constraints:**

- Tenant-aware composite FKs `(institute_id, member_id)`, `(institute_id, invited_by_member_id)`, and `(institute_id, revoked_by_member_id)` → `institute_members(institute_id, id)`.
- Partial UQ `(institute_id, member_id)` WHERE `status = 'pending'` (one pending invitation per member).
- Partial UQ `(institute_id, email)` WHERE `status = 'pending'` (prevents duplicate pending invitations per email in an institute).
- `token_hash` is required and non-empty when `status = 'pending'`, and cleared (`NULL`) once accepted, revoked, or expired.
- `expires_at > sent_at`.
- `accepted_at` and `accepted_auth_id` are both set iff `status = 'accepted'`; `revoked_at` and `revoked_by_member_id` are both set iff `status = 'revoked'`.

**Indexes:**

- `(institute_id, status)`
- `(institute_id, member_id, created_at DESC)`
- `(expires_at)` WHERE `status = 'pending'`

## 14. Relationship Summary

| Parent            | Child                       | Cardinality |
| ----------------- | --------------------------- | ----------- |
| institute_auth    | institute_auth_sessions     | 1:N         |
| institute_auth    | institute_members           | 1:N         |
| institutes        | institute_branches          | 1:N         |
| institutes        | institute_members           | 1:N         |
| institutes        | Owner membership            | 1:1         |
| institute_members | institute_employees         | 1:0..1      |
| institute_members | institute_professors        | 1:0..1      |
| institute_members | institute_member_invitations | 1:N        |
| institutes        | institute_roles             | 1:N         |
| institute_roles   | institute_permissions       | M:N         |
| institute_members | institute_roles             | M:N         |
| institute_members | institute_branches          | M:N         |

## 15. Transactional Invariants

### Institute onboarding

Atomically establish:

- Institute.
- Owner membership linked to authentication.
- Default branch.
- Required predefined roles and permissions.
- Applicable initial configuration.

Subscription initialization follows the approved platform policy.

### Ownership transfer

- Validate existing ownership and transfer authority.
- Validate the recipient's active membership and authentication.
- Update the authoritative owner reference.
- Preserve the relevant audit event.
- Prevent an institute from becoming ownerless.

### Branch lifecycle

- Maintain exactly one active default branch.
- Validate operational dependencies before archiving a branch.
- Preserve historical branch references.

### Membership and authorization changes

- Prevent unauthorized role and permission escalation.
- Validate branch assignments against delegated authority.
- Revoke relevant institute access without disabling unrelated memberships.
- Preserve employment and academic history.
- Record sensitive changes in the applicable audit domain.

## 16. Tenant Isolation

Tenant-scoped entities:

- institutes
- institute_branches
- institute_members
- institute_employees
- institute_professors
- institute_roles
- institute_role_permissions
- institute_member_roles
- institute_member_branches
- institute_member_invitations

For `institutes`, the primary key represents the tenant identifier.

Global entities:

- institute_auth
- institute_auth_sessions
- institute_permissions

Global authentication records require dedicated identity-based access policies rather than ordinary institute-scoped policies.

Tenant authorization must validate membership, institute context, permissions, branch scope and applicable subscription entitlements.

## 17. Migration Dependency Order

1. `institute_auth`
2. `institute_auth_sessions`
3. `institute_permissions`
4. `institutes` with staged owner constraint
5. `institute_branches`
6. `institute_members`
7. Complete institute owner foreign key
8. `institute_employees`
9. `institute_professors`
10. `institute_roles`
11. `institute_role_permissions`
12. `institute_member_roles`
13. `institute_member_branches`
14. `institute_member_invitations`

Apply required indexes, constraints and RLS policies according to the approved migration strategy.

## 18. Pending Implementation Decisions

Resolved in [Architecture Decisions](../DECISIONS.md) (`DEC-2026-001` through `DEC-2026-008`, `DEC-2026-012` through `DEC-2026-015`, and `DEC-2026-061`): Supabase client + RPC transaction strategy, custom auth with minted Supabase-compatible JWTs and `private` schema RLS helpers, database-generated primary keys (`gen_random_uuid()`), finalized `institute_employees` values, deferred owner FK, Foundation `institute_permissions` seeding (including `institute.read`, `branches.read`, `members.read`, `members.invite`, `employees.read`, and `professors.read`), Institute Auth session TTLs (`900s` access / `2592000s` refresh) & single-use refresh rotation, password-less pending registration with hashed email activation links and atomic activation of the account, initial institute, onboarding and trial, Institute RBAC system-role protections, branch authorization predicates, anti-escalation RLS/RPC enforcement, atomic branch lifecycle & quota RPCs, `institute_member_invitations` persistence, dual-flow verified member invitation acceptance/linking, and atomic employee/professor management RPCs, lifecycle triggers, and tightened RLS.

Remaining flow and operational decisions:

- MFA enforcement and password recovery mechanisms.
- Exact institute lifecycle transitions beyond initial setup.
- Remaining domain-specific predefined role permission mappings (`receptionist`, `accountant`, `counselor`, `professor`) as dependent modules are implemented.
- Ownership transfer authorization safeguards.
- Initial subscription provisioning.
- Profile avatar storage and access mechanism.
- Audit integration and data retention.

Finalize applicable remaining decisions before implementing their dependent application modules or migrations.
