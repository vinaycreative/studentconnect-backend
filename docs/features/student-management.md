# Feature: student-management

- **Status:** Complete
- **Branch:** feat/student-management
- **Owner/session:** Milestone 1 — Student Management Core

## Goal & scope
- **Outcome:** Provide end-to-end Student Management for coaching institutes: courses/classes, batches, student admissions, profile management, batch enrollments, student records, and ID card data extraction.
- **In scope:**
  - Database schema & RLS migration: `courses`, `batches`, `students`, `batch_enrollments`.
  - Class/Course management: list, create, retrieve with batch relationships.
  - Batch management: list, create, capacity tracking.
  - Student Admissions: validate inputs, enforce unique admission number per institute, optional initial batch enrollment.
  - Student Profiles & Records: search, pagination, filter by batch/status, profile update.
  - Batch Enrollment API: enroll, drop/unenroll.
  - Student ID Card data endpoint: formatted for printable/digital ID cards.
  - RBAC: Institute Admin and Staff can manage; Teachers can view; Students can view only their own record.
- **Out of scope (deferred):**
  - QR attendance tracking on ID cards (covered in Attendance Management module).
  - Fee collection linked to admissions (covered in Fees Management module).
  - Bulk CSV import of students (enhancement).

## Contracts

### 1. HTTP Boundaries & Endpoints
- `GET /v1/classes`:
  - Auth: `requireAuth`, `requireTenant`
  - Query: `?branchId=uuid`
  - Output: `200 OK` with `{ data: Course[] }`
- `POST /v1/classes`:
  - Auth: `requireAuth`, `requireTenant`, `requireRole(['institute_admin', 'staff'])`
  - Body: `{ name: string, code?: string, branchId?: string, description?: string }`
  - Output: `201 Created` with `{ data: Course }`
- `GET /v1/classes/:id`:
  - Auth: `requireAuth`, `requireTenant`
  - Output: `200 OK` with `{ data: Course }`
- `GET /v1/batches`:
  - Auth: `requireAuth`, `requireTenant`
  - Query: `?courseId=uuid&academicYearId=uuid&branchId=uuid`
  - Output: `200 OK` with `{ data: Batch[] }`
- `POST /v1/batches`:
  - Auth: `requireAuth`, `requireTenant`, `requireRole(['institute_admin', 'staff'])`
  - Body: `{ name: string, code?: string, courseId: string, academicYearId: string, branchId?: string, startTime?: string, endTime?: string, maxCapacity?: number }`
  - Output: `201 Created` with `{ data: Batch }`
- `GET /v1/batches/:id`:
  - Auth: `requireAuth`, `requireTenant`
  - Output: `200 OK` with `{ data: Batch }`
- `POST /v1/students/admit`:
  - Auth: `requireAuth`, `requireTenant`, `requireRole(['institute_admin', 'staff'])`
  - Body: `{ admissionNumber: string, firstName: string, lastName: string, branchId?: string, email?: string, phone?: string, dateOfBirth?: string, gender?: 'male'|'female'|'other', bloodGroup?: string, address?: object, guardianName?: string, guardianPhone?: string, initialBatchId?: string }`
  - Output: `201 Created` with `{ data: { student: Student, enrollment?: BatchEnrollment } }`
- `GET /v1/students`:
  - Auth: `requireAuth`, `requireTenant`
  - Query: `?search=string&batchId=uuid&branchId=uuid&status=string&page=number&limit=number`
  - Output: `200 OK` with `{ data: Student[], pagination: { page, limit, total, totalPages } }`
- `GET /v1/students/:id`:
  - Auth: `requireAuth`, `requireTenant`
  - Output: `200 OK` with `{ data: StudentDetail }` (includes active batch enrollments)
- `PATCH /v1/students/:id`:
  - Auth: `requireAuth`, `requireTenant`, `requireRole(['institute_admin', 'staff'])`
  - Body: `{ firstName?: string, lastName?: string, phone?: string, email?: string, address?: object, guardianPhone?: string, status?: string }`
  - Output: `200 OK` with `{ data: Student }`
- `POST /v1/students/:id/enroll`:
  - Auth: `requireAuth`, `requireTenant`, `requireRole(['institute_admin', 'staff'])`
  - Body: `{ batchId: string }`
  - Output: `201 Created` with `{ data: BatchEnrollment }`
- `DELETE /v1/students/:id/enroll/:batchId`:
  - Auth: `requireAuth`, `requireTenant`, `requireRole(['institute_admin', 'staff'])`
  - Output: `204 No Content`
- `GET /v1/students/:id/id-card`:
  - Auth: `requireAuth`, `requireTenant`
  - Output: `200 OK` with `{ data: StudentIdCardData }`

### 2. Data & RLS Contracts
- Tables: `courses`, `batches`, `students`, `batch_enrollments`.
- All tables carry `institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE`.
- Non-bypassable PostgreSQL Row-Level Security (RLS) active on all tables.
- Helper `current_user_is_staff_or_admin(institute_id)` restricts write access.

## Acceptance criteria & verification
| ID | Observable result | Test / evidence | Status |
| --- | --- | --- | --- |
| AC-01 | SQL migration creates tables, foreign keys, indexes, and RLS policies | `supabase/migrations/20261123000001_student_management.sql` | Done |
| AC-02 | Classes & Batches APIs support listing and creating with Zod validation | `tests/students.test.ts` | Done |
| AC-03 | Student Admission API admits student with unique admission number and optional batch enrollment | `tests/students.test.ts` | Done |
| AC-04 | Duplicate admission number in the same institute returns 409 conflict | `tests/students.test.ts` (negative test) | Done |
| AC-05 | Students list API supports search, filtering, and pagination | `tests/students.test.ts` | Done |
| AC-06 | Cross-tenant and RBAC isolation blocks unauthorized operations | `tests/students.test.ts` | Done |

## Plan / checkpoints
- [x] Checkpoint 1: Feature scope & contract design
- [x] Checkpoint 2: Migration authoring (courses, batches, students, enrollments + RLS)
- [x] Checkpoint 3: Zod schemas & repository implementation
- [x] Checkpoint 4: Service, controller, and routes implementation
- [x] Checkpoint 5: Comprehensive unit/integration tests and verification (31 tests total passing)
- [x] Checkpoint 6: Route registration in `src/app.ts` and documentation update
