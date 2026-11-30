# Academic Structure Domain

**Version:** 1.0
**Status:** Approved business requirements
**Database:** `../database/02-academic-structure.md`

## Purpose

Manage academic sessions, courses, subjects, batches, classrooms and professor teaching assignments.

## 1. Academic Sessions

- Academic sessions represent defined academic periods.
- Sessions belong to the institute and can be shared across branches.
- Institutes may define flexible academic periods with start and end dates.
- Multiple sessions may coexist or overlap.
- Session association is optional where an institute operates without fixed academic periods.
- Completing or archiving a session must preserve associated historical records.

## 2. Courses and Programs

Courses and programs represent the same business entity.

- Courses belong to the institute rather than individual branches.
- Maintain course codes, names, descriptions, duration and standard fees.
- Course duration may be expressed in days, weeks, months or years.
- Courses may operate with or without subjects.
- A course may be offered through multiple branches and batches.
- Course definitions remain independent of student enrollments.
- Changes to course pricing must not modify existing student fee agreements.
- Inactive or archived courses must preserve historical enrollments and academic records.

## 3. Branch Availability and Pricing

Courses support two availability modes:

- All branches.
- Selected branches.

All-branch availability includes newly created active branches. Selected-branch availability requires explicit assignment.

- Each course has a standard institute-level fee.
- Individual branches may override the standard fee.
- Branch pricing overrides do not require duplicate course definitions.
- The applicable branch price becomes the reference price during admission.
- Authorized staff may negotiate individual student fees through the finance domain.
- Changes to availability must not invalidate historical enrollments.
- New batches and admissions require valid course availability at the applicable branch.

## 4. Subjects

- Subjects belong to the institute.
- A subject may be associated with multiple courses where the curriculum is compatible.
- Courses may contain multiple subjects or operate without subjects.
- Subject ordering within a course is configurable.
- Subject definitions must not be duplicated unnecessarily across branches or courses.
- Historical academic records must remain valid when course subject configurations change.

## 5. Batches

Batches represent operational groups of students participating in a course.

- Each batch belongs to exactly one institute, branch and course.
- A batch may optionally belong to an academic session.
- Maintain batch codes, names, descriptions, capacity and applicable dates.
- A course may have multiple batches within the same branch.
- Multiple professors may teach within the same batch.
- Students join batches through their course enrollments.
- Batch assignment may occur after admission.
- Student transfers must preserve previous batch participation.
- Batch capacity must be enforced when configured.
- Current student counts are derived from effective batch assignments.
- Completing or archiving a batch must preserve academic and enrollment history.

Timetables, lecture occurrences and attendance are managed by the academic operations domain.

## 6. Classrooms

- Classrooms belong to individual branches.
- Maintain classroom codes, names, optional capacity and relevant facilities.
- Classroom management is optional for institutes that do not require physical room scheduling.
- Classrooms may be shared by multiple batches at different times.
- Classroom allocation occurs through lecture scheduling rather than permanent batch ownership.
- Scheduling must prevent conflicting classroom allocations.

## 7. Professor Subject Expertise

- Professors may have expertise in multiple subjects.
- A subject may have multiple eligible professors.
- Subject expertise represents teaching capability, not an actual teaching assignment.
- Expertise does not automatically authorize access to students, batches or branches.

## 8. Professor Batch Assignments

- Professors may teach multiple batches across authorized operational locations.
- A batch may have multiple assigned professors.
- Teaching assignments may identify a specific subject.
- Subject association is optional for courses without subjects.
- When a subject is specified, it must belong to the batch's course.
- Teaching assignments support effective dates and lifecycle status.
- Reassignment must preserve historical teaching responsibilities.
- Teaching assignments do not automatically grant administrative permissions.

Actual lecture scheduling, substitutions and conflict management belong to the academic operations domain.

## 9. Business Invariants

- Courses, subjects and academic sessions are institute-level resources.
- Batches and classrooms are branch-level resources.
- A batch must reference a course available at its branch when created.
- Course pricing and student fee agreements are independent.
- Batch capacity cannot be exceeded when a limit is configured.
- Professor expertise, teaching assignments and administrative access are independent.
- Academic relationships must remain within the same institute.
- Archived academic records must preserve dependent historical information.
- Operational counts must derive from authoritative records.

## 10. Dependencies

- Foundation: institutes, branches, professors and authorization.
- Student lifecycle: enrollments and batch participation.
- Finance: applicable course pricing and student fee agreements.
- Academic operations: lectures, attendance, learning materials and examinations.
- Website: explicitly approved public course and professor information.

## 11. Pending Decisions

- Historical curriculum versioning requirements.
- Handling existing batches when course branch availability changes.
- Exact batch capacity and lifecycle transition policies.

Resolve these requirements before implementing affected operations. Do not introduce additional academic entities without an approved business requirement.
