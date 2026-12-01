# Database Standards

**Version:** 1.0
**Status:** Approved logical architecture standards
**Database:** PostgreSQL
**Infrastructure:** Supabase

## 1. Database Architecture

- Shared PostgreSQL database and shared application schema.
- Institute is the primary tenant boundary.
- Branches are operational subdivisions, not independent tenants.
- PostgreSQL is the authoritative source of business data.
- Use relational modeling for independent business entities and relationships.
- Avoid unnecessary tables, duplicated authoritative data and premature infrastructure complexity.

## 2. Naming Conventions

Use lowercase snake_case for database identifiers.

Table names follow hierarchical business-domain naming:

`<domain>_<entity>_<relationship_or_purpose>`

| Prefix         | Responsibility                        |
| -------------- | ------------------------------------- |
| `institute_`   | Institute organization and operations |
| `student_`     | Student lifecycle                     |
| `student_fee_` | Student financial operations          |
| `academic_`    | Academic structure and operations     |
| `platform_`    | Internal SaaS business                |
| `shared_`      | Cross-domain infrastructure           |

Root entities may use standalone names, including `institutes` and `students`.

Authentication tables use the singular `_auth` convention:

- `institute_auth`
- `student_auth`
- `platform_auth`

Naming examples:

- `institute_member_roles`
- `student_batch_assignments`
- `student_fee_payment_allocations`
- `academic_professor_subjects`
- `academic_student_exam_results`
- `platform_subscription_invoices`
- `shared_background_jobs`

Do not prefix tables with frontend application names such as `crm_` or `portal_`.

Avoid repeating the complete foreign-key hierarchy in table names.

## 3. Column Naming

| Convention         | Example                     |
| ------------------ | --------------------------- |
| Primary identifier | `id`                        |
| Foreign key        | `student_id`                |
| Tenant identifier  | `institute_id`              |
| Branch identifier  | `branch_id`                 |
| Boolean            | `is_default`                |
| Business status    | `status`                    |
| Event timestamp    | `published_at`              |
| Business date      | `admission_date`            |
| Responsible actor  | `created_by`, `verified_by` |
| Monetary value     | `amount`, `base_fee`        |
| External reference | `transaction_reference`     |

Actor references must identify the applicable actor type explicitly when multiple authentication boundaries are supported.

Use meaningful business terminology. Avoid ambiguous names such as `data`, `value`, `type_id` or `user_id` when a more precise name exists.

## 4. PostgreSQL Data Types

| Data                          | Type          |
| ----------------------------- | ------------- |
| Entity identifiers            | UUID          |
| Names, descriptions and codes | TEXT          |
| Email and phone numbers       | TEXT          |
| Boolean flags                 | BOOLEAN       |
| General counts                | INTEGER       |
| Small bounded numbers         | SMALLINT      |
| Large counters and file sizes | BIGINT        |
| Monetary amounts              | NUMERIC(14,2) |
| Calendar dates                | DATE          |
| Recurring local times         | TIME          |
| Absolute timestamps           | TIMESTAMPTZ   |
| Structured configuration      | JSONB         |
| IP addresses                  | INET          |

Use domain-specific numeric precision where required, such as academic marks and percentages.

Never use floating-point types for financial amounts.

Store absolute timestamps consistently and interpret business dates and recurring schedules using the applicable institute timezone.

Normalize emails, phone numbers, hostnames and other identifiers according to their approved validation rules.

## 5. Primary Keys

- Use UUID identifiers for independent business entities.
- Prefer UUIDv7 where supported by the selected implementation.
- Use composite primary keys for pure relationship tables when appropriate.
- Introduce independent relationship IDs when relationships have their own lifecycle, history or dependent records.
- Human-readable business codes must remain independent of primary identifiers.
- Do not use business codes as relational primary keys.

The UUID generation mechanism must be consistent across migrations and application code.

## 6. Tenant Isolation

Every tenant-owned entity must contain `institute_id`.

Global catalogs, global authentication identities and explicitly shared platform records are exceptions.

- Tenant identity must derive from verified authorization context.
- Never trust caller-supplied tenant identifiers without validation.
- Apply RLS policies to applicable tenant-owned data.
- Use restricted database roles for normal application access.
- Reserve privileged database access for explicitly authorized operations.
- Prevent cross-tenant relationships through database constraints.
- Keep tenant context safely scoped to each database transaction or request.

Application authorization and database isolation are complementary controls.

## 7. Foreign Keys and Relationships

Use tenant-aware composite foreign keys for relationships between tenant-owned entities.

Illustrative pattern:

```sql
UNIQUE (institute_id, id)

FOREIGN KEY (institute_id, student_id)
    REFERENCES students (institute_id, id)
```

Apply the required composite uniqueness constraints to referenced entities.

- All relationship columns must use compatible data types.
- Foreign keys must identify authoritative entities.
- Branch-related relationships must validate the applicable institute and operational scope.
- Use nullable foreign keys only when the relationship is genuinely optional.
- Enforce one-to-one relationships through uniqueness constraints.
- Enforce many-to-many relationships through appropriate relationship entities.
- Prevent duplicate relationship records.

A valid foreign key alone does not establish business authorization.

## 8. Constraints and Validation

Enforce critical data invariants at the database level wherever practical.

Use:

- Primary keys.
- Foreign keys.
- Unique constraints.
- Partial unique indexes.
- NOT NULL constraints.
- CHECK constraints.
- Exclusion constraints where applicable.
- Transactional validation for cross-record invariants.

Examples:

- Nonnegative financial amounts.
- Valid date ranges.
- Valid attendance statuses.
- Unique active batch assignments.
- Non-overlapping effective subscription periods.
- One default branch per institute.
- Valid financial and academic relationships.

Cross-record invariants that cannot be expressed through ordinary CHECK constraints require appropriate transactional enforcement.

Application validation does not replace database integrity constraints.

## 9. Status and Lifecycle

Use explicit business lifecycle statuses.

- Prefer constrained TEXT values unless an approved requirement justifies another approach.
- Define allowed statuses in the corresponding schema specification.
- Validate lifecycle transitions in the responsible business service.
- Use database enforcement where required for critical invariants.
- Preserve historical records when entities become inactive, completed, cancelled or archived.
- Do not create separate status lookup tables for simple fixed lifecycle values.

Do not introduce generic soft deletion across every table.

Deletion behavior must follow the entity's business purpose and retention requirements.

## 10. Timestamps and Audit Fields

Use timestamps according to entity responsibility.

| Column         | Responsibility                |
| -------------- | ----------------------------- |
| `created_at`   | Record creation               |
| `updated_at`   | Last mutable record update    |
| `created_by`   | Responsible creation actor    |
| `published_at` | Publication event             |
| `completed_at` | Completion event              |
| `cancelled_at` | Cancellation event            |
| `voided_at`    | Financial or operational void |
| `expires_at`   | Expiration boundary           |

- Independent mutable entities generally include `created_at` and `updated_at`.
- Immutable transaction and event records do not require unnecessary update timestamps.
- Pure relationship tables include timestamps only when required.
- Use business-specific event timestamps rather than relying solely on generic audit timestamps.
- Record responsible actors for important business operations.

The mechanism maintaining `updated_at` must be consistent.

## 11. JSONB Usage

Use JSONB for structured information that does not require independent relational ownership or lifecycle.

Appropriate examples:

- Institute settings.
- Branding configuration.
- Student guardian details.
- Educational background.
- Notification preferences.
- Website content sections.
- Published content snapshots.
- Financial document snapshots.
- Provider-specific metadata.

Do not use JSONB as a replacement for:

- Core entity relationships.
- Financial transaction records.
- User role assignments.
- Enrollment relationships.
- Independently managed business entities.
- Frequently queried relational attributes.

JSONB structures require application-level validation.

Embedded file or entity references must be validated for ownership, existence and access eligibility.

## 12. Data Ownership and Duplication

Every business attribute must have an authoritative source.

Do not persist calculated values independently unless an approved performance or historical requirement justifies it.

Examples of derived information:

- Student counts.
- Batch occupancy.
- Outstanding fee balances.
- Attendance percentages.
- Examination totals.
- Subscription usage.
- Recurring revenue metrics.

Intentional snapshots are permitted for:

- Original fee agreements.
- Issued receipts and invoices.
- Published website content.
- Historical commercial terms.
- Required historical operational context.

Snapshots preserve historical meaning and must not become competing authoritative records.

## 13. Financial Integrity

- Use consistent decimal precision and currency.
- Preserve original financial agreements and confirmed transaction history.
- Distinguish obligations, collections, allocations, adjustments and refunds.
- Use explicit reversal or correction mechanisms.
- Never silently overwrite confirmed financial amounts.
- Prevent over-allocation and excessive refunds.
- Use atomic transactions for related financial writes.
- Protect shared financial balances against concurrent modification.
- Enforce idempotency for operations that may be retried.
- Preserve historical transaction branch and date information.

Exact financial invariants belong to the applicable finance and platform schema specifications.

## 14. Indexing

Design indexes around actual access patterns and integrity requirements.

Prioritize:

- Tenant-scoped queries.
- Frequently accessed foreign keys.
- Common branch and status filters.
- Chronological queries.
- Bounded pagination.
- Uniqueness and duplicate prevention.
- Background processing eligibility.

Example patterns:

```sql
(institute_id, status)
(institute_id, branch_id)
(institute_id, created_at)
(institute_id, student_id)
(status, available_at)
```

- Use composite indexes according to actual filter and ordering requirements.
- Avoid redundant indexes already covered by existing constraints.
- Use partial indexes where appropriate.
- Do not index every column by default.
- Evaluate expensive queries using execution plans and measured workloads.

## 15. Transactions and Concurrency

Related business operations must execute within a real database transaction.

Apply appropriate concurrency controls to:

- Institute onboarding.
- Ownership transfer.
- Student admission.
- Batch capacity enforcement.
- Batch and branch transfers.
- Financial collections and adjustments.
- Examination publication.
- Subscription transitions.
- Subscription usage limits.

Use a consistent locking strategy for operations affecting shared resources.

Support idempotency where duplicate requests could produce duplicate business effects.

External notifications, document generation and other external operations must execute outside business transactions.

Use transactional outbox events when reliable post-transaction processing is required.

## 16. Deletion and Historical Preservation

Define deletion behavior per entity.

- Use restrictive foreign-key behavior for important historical relationships.
- Allow cascading deletion only for genuinely dependent records where history is unnecessary.
- Do not cascade-delete financial or academic history.
- Prefer lifecycle transitions for entities with historical dependencies.
- Preserve issued financial documents and published academic records.
- Customer subscription expiry must not trigger automatic data deletion.
- File deletion must respect active references and retention requirements.

Destructive migrations and permanent data removal require explicit approval.

## 17. Migrations

Store executable migrations in `supabase/migrations/`.

- Use version-controlled, ordered migration files.
- Follow approved schema specifications.
- Create dependencies in a valid order.
- Include applicable constraints, indexes and RLS policies.
- Use consistent database object naming.
- Do not modify previously applied migrations without an approved migration strategy.
- Prefer forward-compatible changes.
- Document migration impact and recovery plans for risky changes.
- Verify migrations against an isolated development or test database.
- Never apply production migrations without explicit authorization.

Database documentation describes intended schema. Applied migrations and database inspection establish actual schema state.

## 18. Schema Evolution

When proposing a new table, column, constraint or relationship:

1. Read the relevant domain requirements and database specification.
2. Inspect existing migrations and database dependencies.
3. Identify the business requirement and authoritative data owner.
4. Determine whether an existing entity already supports the requirement.
5. Evaluate tenant isolation, security and historical implications.
6. Assess affected queries, APIs, reports and dependent modules.
7. Define the migration, compatibility and verification strategy.
8. Obtain approval for structural changes.
9. Update the authoritative schema documentation and relevant decisions.
10. Implement and verify the migration.

Do not create duplicate entities or introduce schema changes merely to simplify an individual API.

## 19. Verification

Database-sensitive features require relevant verification of:

- Migration execution.
- Required constraints.
- Valid and invalid relationships.
- Cross-tenant access denial.
- Branch-level authorization.
- Transaction rollback.
- Concurrent operations.
- Duplicate request handling.
- Historical data preservation.

Mocked repository tests do not prove actual database behavior.

Never claim that database constraints or RLS policies are verified without executing applicable database tests.

## 20. Scalability

- Start with shared PostgreSQL infrastructure.
- Use connection pooling and appropriate query projections.
- Apply bounded pagination and efficient batch operations.
- Store binary file content in object storage.
- Monitor high-growth operational tables.
- Introduce caching, aggregates, partitioning or read replicas only when justified by measured requirements.
- Avoid premature database sharding and customer-specific databases.

## 21. Pending Technical Decisions

Resolved in [Architecture Decisions](../DECISIONS.md) (`DEC-2026-001` through `DEC-2026-004`): `@supabase/supabase-js` with PostgreSQL RPCs for multi-table transactions, application-generated UUIDv7 with `gen_random_uuid()` fallback, minted Supabase-compatible JWTs with `private` schema RLS predicates, and imperative migrations in `supabase/migrations/`.

Remaining pending decisions:

- Session TTL, refresh-token rotation and recovery persistence details.
- Local and CI database verification workflow (Docker / isolated test database).
- Database retention and archival policies.

Resolve applicable pending decisions before implementing affected migrations.

## 22. Documentation Authority

- `PROJECT.md` defines product scope.
- `domains/` defines business requirements.
- `database/STANDARDS.md` defines common database rules.
- Individual database specifications define entities and relationships.
- `DECISIONS.md` records approved architectural changes.
- Migrations define executable schema changes.

When documentation and implementation disagree, investigate and reconcile the difference before proceeding.

Do not silently modify approved business rules or database architecture.
