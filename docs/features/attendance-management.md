# Feature: attendance-management

- **Status:** Complete
- **Branch:** feat/attendance-management
- **Owner/session:** Milestone 1 — Attendance Management Core

## Goal & scope
- **Outcome:** Provide an accurate, high-performance attendance tracking system for coaching institutes and junior colleges: dynamic time-bounded QR code generation for classroom displays, QR-based student check-in, manual/batch marking for teachers, individual attendance records, and batch monthly attendance reports.
- **In scope:**
  - Database schema & RLS migration: `attendance_sessions`, `attendance_records`.
  - Session & QR API: create attendance sessions for batches, generate/rotate dynamic QR tokens with expiry timestamps, close sessions.
  - Check-in API: student check-in using QR tokens (validating expiry and batch enrollment) or scanner check-in via student ID/admission number.
  - Batch Marking API: mark attendance for multiple students in a session (present, absent, late, excused).
  - Student Attendance History API: retrieve student attendance records, calculate overall percentage attendance (e.g. 94.2%).
  - Batch Attendance Reports API: aggregate batch-level statistics (total sessions, present/absent counts, low attendance alerts).
  - RBAC: Teachers, Staff, and Admins can create sessions and mark attendance; Students can view only their own attendance records.
- **Out of scope (deferred):**
  - Biometric hardware driver integration.
  - Automated SMS/WhatsApp absent notification delivery.

## Contracts

### 1. HTTP Boundaries & Endpoints
- `POST /v1/attendance/sessions`:
  - Auth: `requireAuth`, `requireTenant`, `requireRole(['institute_admin', 'staff', 'teacher'])`
  - Body: `{ batchId: string, title?: string, sessionDate?: string, branchId?: string, qrExpiryMinutes?: number }`
  - Output: `201 Created` with `{ data: AttendanceSession }`
- `GET /v1/attendance/sessions`:
  - Auth: `requireAuth`, `requireTenant`
  - Query: `?batchId=uuid&date=YYYY-MM-DD`
  - Output: `200 OK` with `{ data: AttendanceSession[] }`
- `GET /v1/attendance/sessions/:id`:
  - Auth: `requireAuth`, `requireTenant`
  - Output: `200 OK` with `{ data: AttendanceSessionDetail }` (includes summary: totalMarked, presentCount, lateCount, absentCount, excusedCount)
- `POST /v1/attendance/sessions/:id/qr`:
  - Auth: `requireAuth`, `requireTenant`, `requireRole(['institute_admin', 'staff', 'teacher'])`
  - Body: `{ expiryMinutes?: number }`
  - Output: `200 OK` with `{ data: { qrCodeToken: string, qrExpiresAt: string } }`
- `PATCH /v1/attendance/sessions/:id/close`:
  - Auth: `requireAuth`, `requireTenant`, `requireRole(['institute_admin', 'staff', 'teacher'])`
  - Output: `200 OK` with `{ data: AttendanceSession }`
- `POST /v1/attendance/check-in`:
  - Auth: `requireAuth`, `requireTenant`
  - Body: `{ qrToken: string, studentId?: string }`
  - Output: `201 Created` with `{ data: AttendanceRecord }`
- `POST /v1/attendance/sessions/:id/mark-batch`:
  - Auth: `requireAuth`, `requireTenant`, `requireRole(['institute_admin', 'staff', 'teacher'])`
  - Body: `{ records: { studentId: string, status: 'present'|'absent'|'late'|'excused', remarks?: string }[] }`
  - Output: `200 OK` with `{ data: AttendanceRecord[] }`
- `GET /v1/attendance/students/:studentId`:
  - Auth: `requireAuth`, `requireTenant`
  - Query: `?batchId=uuid&startDate=YYYY-MM-DD&endDate=YYYY-MM-DD`
  - Output: `200 OK` with `{ data: { studentId: string, summary: { totalSessions, presentCount, lateCount, absentCount, excusedCount, attendancePercentage }, records: AttendanceRecord[] } }`
- `GET /v1/attendance/reports/batch`:
  - Auth: `requireAuth`, `requireTenant`, `requireRole(['institute_admin', 'staff', 'teacher'])`
  - Query: `batchId=uuid&startDate=YYYY-MM-DD&endDate=YYYY-MM-DD`
  - Output: `200 OK` with `{ data: BatchAttendanceReport }`

### 2. Data & RLS Contracts
- Tables: `attendance_sessions`, `attendance_records`.
- All tables carry `institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE`.
- Non-bypassable PostgreSQL RLS active on both tables.
- Helper `current_user_can_mark_attendance()` allows teachers, staff, and admins to manage.
- Students can view only their own records.

## Acceptance criteria & verification
| ID | Observable result | Test / evidence | Status |
| --- | --- | --- | --- |
| AC-01 | SQL migration creates tables, foreign keys, indexes, and RLS policies | `supabase/migrations/20261123000003_attendance_management.sql` | Done |
| AC-02 | Attendance Sessions API supports session creation, dynamic QR token generation, and expiry | `tests/attendance.test.ts` | Done |
| AC-03 | QR Check-in API validates token authenticity, expiry window, and enrolls attendance | `tests/attendance.test.ts` | Done |
| AC-04 | Expired QR token returns 400 error | `tests/attendance.test.ts` (negative test) | Done |
| AC-05 | Batch marking API allows teacher to bulk mark records for an entire session | `tests/attendance.test.ts` | Done |
| AC-06 | Student Attendance History & Batch Report APIs compute attendance statistics and percentages accurately | `tests/attendance.test.ts` | Done |

## Plan / checkpoints
- [x] Checkpoint 1: Feature scope & contract design
- [x] Checkpoint 2: Migration authoring (session & records tables, indexes, constraints, RLS)
- [x] Checkpoint 3: Zod schemas & repository implementation
- [x] Checkpoint 4: Service, controller, and routes implementation
- [x] Checkpoint 5: Comprehensive unit/integration tests and verification (55 tests total passing)
- [x] Checkpoint 6: Route registration in `src/app.ts` and documentation update
