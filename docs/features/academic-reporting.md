# BE-13 — Academic Performance & Reporting

- **Status:** Implemented; locally verified
- **Branch:** `feat/be-13-academic-performance-reporting` (branched from `feat/be-12-student-results-grading`)

## Scope

- Read-only SQL aggregation reporting across student, batch, course, subject, and institute/branch overview dimensions.
- Zero new tables, materialized views, caching layers, or background aggregation jobs.
- Strictly reuses approved rules from `DEC-2026-033`, `DEC-2026-035`, `DEC-2026-037`, `DEC-2026-040`, `DEC-2026-041`, and `DEC-2026-042`.
- Leaves existing BE-05/BE-08/BE-10/BE-12 summary endpoints intact.
- Excludes ranking, GPA/CGPA, predictive/at-risk scores, PDF report cards, cross-course combined scores, and financial reporting.

## Query performance (local Supabase, small multi-entity fixture)

- `GET /academic-reports/batches/:batchId`: 12.8–15.4 ms
- `GET /academic-reports/subjects/:subjectId`: 13.7 ms
- `GET /academic-reports/courses/:courseId`: 13.0 ms
- `GET /academic-reports/overview`: 14.7 ms

Large-scale production benchmarking remains a future operational step once representative institute volumes exist.

## Implementation checkpoints

- [x] Forward migration `20261216200032_be13_academic_reporting_rpcs.sql` with 5 read-only `SECURITY DEFINER STABLE` aggregation RPCs.
- [x] Zod validation, repository, service, controller, routes, error mappings, and regenerated `src/types/supabase.ts`.
- [x] Unit and local integration tests covering separation, weighted math, pagination independence, empty/zero-denominator handling, archival preservation, branch/professor/cross-tenant isolation.
- [x] API, feature, state, and changelog documentation.
