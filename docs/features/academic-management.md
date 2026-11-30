# Feature: academic-management

- **Status:** Complete
- **Branch:** feat/academic-management
- **Owner/session:** Milestone 1 — Academic Management Core

## Goal & scope
- **Outcome:** Provide a comprehensive academic evaluation and exam management system for coaching institutes and junior colleges: question bank curation, online and offline exam scheduling, question-to-exam linking, automated and manual scoring/grading, student performance scorecards, and batch performance analytics.
- **In scope:**
  - Database schema & RLS migration: `questions`, `exams`, `exam_questions`, `exam_results`.
  - Question Bank API: create, filter (subject, topic, difficulty, type), retrieve, update, and soft/hard delete questions with MCQ options and answer keys.
  - Exam Management API: create exams (practice, mock_test, unit_test, midterm, final), set duration, total marks, passing marks, schedule dates, update lifecycle status (`draft`, `published`, `ongoing`, `completed`, `cancelled`).
  - Exam Questions API: link questions to exams with custom sectional marking and negative marking weights.
  - Exam Results & Evaluation API: record individual or batch exam submissions and results, calculate percentages, assign letter grades (`A+`, `A`, `B`, `C`, `D`, `F`), determine pass/fail, and calculate cohort rank.
  - Student Academic History API: retrieve student scorecards across multiple exams with cumulative statistics.
  - Batch & Exam Analytics Reports API: compute highest score, lowest score, average score, pass percentage, and grade distribution.
  - Strict tenant isolation: every table carries `institute_id` and is enforced by Supabase RLS and session context.
  - RBAC: Teachers, Staff, and Institute Admins can manage questions, exams, and results; Students can only access their own published results.
- **Out of scope (deferred):**
  - Live real-time student exam taking websocket timers.
  - Complex LaTeX math rendering engine (stored as plaintext/KaTeX strings).
  - External LMS sync (e.g. Moodle).

## Contracts

### 1. HTTP Boundaries & Endpoints

#### Question Bank
- `POST /v1/academics/questions`:
  - Auth: `requireAuth`, `requireTenant`, `requireRole(['institute_admin', 'staff', 'teacher'])`
  - Body: `{ courseId?: string, subject: string, topic?: string, difficulty: 'easy'|'medium'|'hard', type: 'mcq_single'|'mcq_multiple'|'numerical'|'descriptive', questionText: string, options?: Array<{ id: string, text: string }>, correctAnswers?: any, explanation?: string, defaultMarks?: number, negativeMarks?: number }`
  - Output: `201 Created` with `{ data: Question }`
- `GET /v1/academics/questions`:
  - Auth: `requireAuth`, `requireTenant`
  - Query: `?subject=string&difficulty=easy&type=mcq_single&courseId=uuid&search=string`
  - Output: `200 OK` with `{ data: Question[] }`
- `GET /v1/academics/questions/:id`:
  - Auth: `requireAuth`, `requireTenant`
  - Output: `200 OK` with `{ data: Question }`
- `PATCH /v1/academics/questions/:id`:
  - Auth: `requireAuth`, `requireTenant`, `requireRole(['institute_admin', 'staff', 'teacher'])`
  - Body: Partial update
  - Output: `200 OK` with `{ data: Question }`
- `DELETE /v1/academics/questions/:id`:
  - Auth: `requireAuth`, `requireTenant`, `requireRole(['institute_admin', 'staff', 'teacher'])`
  - Output: `200 OK` with `{ message: 'Question deleted successfully' }`

#### Exams & Schedules
- `POST /v1/academics/exams`:
  - Auth: `requireAuth`, `requireTenant`, `requireRole(['institute_admin', 'staff', 'teacher'])`
  - Body: `{ courseId?: string, batchId?: string, title: string, code: string, description?: string, examType: 'practice'|'mock_test'|'unit_test'|'midterm'|'final', durationMinutes: number, totalMarks: number, passingMarks: number, scheduledStartTime?: string, scheduledEndTime?: string }`
  - Output: `201 Created` with `{ data: Exam }`
- `GET /v1/academics/exams`:
  - Auth: `requireAuth`, `requireTenant`
  - Query: `?courseId=uuid&batchId=uuid&status=published&examType=mock_test`
  - Output: `200 OK` with `{ data: Exam[] }`
- `GET /v1/academics/exams/:id`:
  - Auth: `requireAuth`, `requireTenant`
  - Output: `200 OK` with `{ data: ExamDetail }` (includes questions array and question count)
- `PATCH /v1/academics/exams/:id`:
  - Auth: `requireAuth`, `requireTenant`, `requireRole(['institute_admin', 'staff', 'teacher'])`
  - Body: Partial update / status change (`draft`, `published`, `ongoing`, `completed`, `cancelled`)
  - Output: `200 OK` with `{ data: Exam }`
- `POST /v1/academics/exams/:id/questions`:
  - Auth: `requireAuth`, `requireTenant`, `requireRole(['institute_admin', 'staff', 'teacher'])`
  - Body: `{ questionId: string, sectionName?: string, orderIndex?: number, marks: number, negativeMarks?: number }` or array of questions
  - Output: `201 Created` with `{ data: ExamQuestion[] }`
- `DELETE /v1/academics/exams/:id/questions/:questionId`:
  - Auth: `requireAuth`, `requireTenant`, `requireRole(['institute_admin', 'staff', 'teacher'])`
  - Output: `200 OK` with `{ message: 'Question removed from exam' }`

#### Results & Evaluation
- `POST /v1/academics/exams/:id/results`:
  - Auth: `requireAuth`, `requireTenant`, `requireRole(['institute_admin', 'staff', 'teacher'])`
  - Body: `{ results: Array<{ studentId: string, marksObtained: number, status?: 'submitted'|'evaluated'|'absent', remarks?: string }> }`
  - Output: `200 OK` with `{ data: ExamResult[] }`
- `GET /v1/academics/exams/:id/results`:
  - Auth: `requireAuth`, `requireTenant`
  - Output: `200 OK` with `{ data: ExamResultWithRank[] }`
- `GET /v1/academics/students/:studentId/results`:
  - Auth: `requireAuth`, `requireTenant`
  - Output: `200 OK` with `{ data: { studentId: string, summary: { totalExams, passedExams, averagePercentage, gpaOrOverallGrade }, results: ExamResult[] } }`

#### Analytics & Reports
- `GET /v1/academics/reports/exams/:id`:
  - Auth: `requireAuth`, `requireTenant`, `requireRole(['institute_admin', 'staff', 'teacher'])`
  - Output: `200 OK` with `{ data: ExamAnalyticsReport }` (totalStudents, appearedCount, absentCount, highestScore, lowestScore, averageScore, passPercentage, gradeDistribution)
- `GET /v1/academics/reports/batches/:batchId`:
  - Auth: `requireAuth`, `requireTenant`, `requireRole(['institute_admin', 'staff', 'teacher'])`
  - Output: `200 OK` with `{ data: BatchAcademicReport }`

### 2. Data & Security Contracts
- Tables: `questions`, `exams`, `exam_questions`, `exam_results`.
- Strict RLS isolating rows by `institute_id = (auth.jwt()->>'institute_id')::uuid` or session context.
- Automatic grade computation:
  - Percentage >= 90% -> A+
  - Percentage >= 80% -> A
  - Percentage >= 70% -> B
  - Percentage >= 60% -> C
  - Percentage >= 40% -> D
  - Percentage < 40% -> F
- Rank computed dynamically or persisted on evaluation.

## Acceptance criteria & verification
| ID | Observable result | Test / evidence | Status |
| --- | --- | --- | --- |
| AC-01 | SQL migration creates tables, foreign keys, indexes, and RLS policies | `supabase/migrations/20261123000005_academic_management.sql` | Done |
| AC-02 | Question Bank API supports question creation, MCQ options, correct answer validation, and filtering | `tests/academics.test.ts` | Done |
| AC-03 | Exam Management API supports exam creation, status lifecycle, and question composition | `tests/academics.test.ts` | Done |
| AC-04 | Exam Results & Evaluation API records marks, calculates percentage, grade, pass/fail, and ranks | `tests/academics.test.ts` | Done |
| AC-05 | Student Scorecard API aggregates student exam history with GPA/performance summary | `tests/academics.test.ts` | Done |
| AC-06 | Exam Analytics Report API calculates cohort metrics (highest, lowest, average, pass percentage) | `tests/academics.test.ts` | Done |
| AC-07 | Multi-tenant isolation verified: cross-tenant access to questions/exams/results blocked | `tests/academics.test.ts` | Done |

## Plan / checkpoints
- [x] Checkpoint 1: Database migration authoring (`20261123000005_academic_management.sql`)
- [x] Checkpoint 2: Academic Zod schemas (`src/modules/academics/academics.schema.ts`)
- [x] Checkpoint 3: Repository layer (`src/modules/academics/academics.repository.ts`)
- [x] Checkpoint 4: Service layer with grade/ranking calculations (`src/modules/academics/academics.service.ts`)
- [x] Checkpoint 5: Controller and routes (`src/modules/academics/academics.controller.ts`, `academics.routes.ts`)
- [x] Checkpoint 6: Route registration in `src/app.ts` under `/v1/academics` and `/api/v1/academics`
- [x] Checkpoint 7: Comprehensive unit/integration tests (`tests/academics.test.ts`)
- [x] Checkpoint 8: Verification, documentation update, and review
