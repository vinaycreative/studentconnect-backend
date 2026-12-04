# Frontend contract navigation

## Shared contract rules

- Base API: `http://localhost:3001/v1`; health: `/health`. Institute and platform bearer JWTs are separate and non-interchangeable. Platform login requires MFA. Refresh tokens may be supplied via HttpOnly cookies or the validated refresh request body; replay revokes the session.
- Institute context is resolved from route ID, matching `X-Institute-Id`, or scoped JWT. Conflicting header/route produces `400 CONFLICTING_INSTITUTE_CONTEXT`; foreign JWT scope produces `403 CROSS_TENANT_ACCESS_DENIED`; absent active membership produces `403 INSTITUTE_ACCESS_DENIED`. Discovery and switching have their own auth-only routes.
- Follow each router's permission/branch authorizer. Administrative branch authority is not granted by teaching assignments. Entitlements are available to members for feature visibility; usage requires any of `institute.read`, `institute.update`, `branches.manage`, `members.manage`, `employees.manage`, or `roles.manage` (owners qualify). Members without those permissions receive `usage: []` in entitlements; direct snapshot RPCs return `usage: {}`. Subscription/feature gates apply to operational writes.
- Success is `{data: ...}`; collection names and full DTO fields are in controllers/types. Paginated collections use `{data:{collection:[]},pagination:{total,limit,offset}}`; limits/defaults vary by request schema. Some catalogs are unpaginated. Filtered totals remain accurate even when the requested page is empty.
- Errors are `{error:{code,message}}`. Zod validation uses `400 VALIDATION_ERROR`; missing/invalid/expired/revoked authentication uses 401; permission/tenant/entitlement failures generally use 403; missing resources 404; lifecycle/conflict failures 409; rate/cooldown failures 429; unknown failures `500 INTERNAL_ERROR`. Exact domain codes are in the linked services/repositories and shared middleware. Do not branch frontend behavior on message text.
- Field optionality, nullability, enums, normalization and numeric/date bounds are defined by the linked Zod schemas. Response types alone do not establish the HTTP envelope: use the controller alongside them.

Reviewed route inventory: 181 method/path registrations across 17 route files. Each entry resolves its full mount and points to the actual request validators, response handler and authorization guards. Field definitions remain in the linked schemas and DTOs; domain error mappings remain in the linked service/repository files. This avoids a second manually maintained schema copy.

Feature specifications remain the API documentation authority. This index links directly to executable request validators, response types and controllers, and route authorization to avoid duplicating field definitions. Full paths below include mounts from [app.ts](../src/app.ts) and [institute routes](../src/modules/institutes/institutes.routes.ts). A guard link includes surrounding router-level middleware; do not interpret an individual route in isolation.

## batches

[batches.repository.ts](../src/modules/academic/batches/batches.repository.ts) · [batches.schema.ts](../src/modules/academic/batches/batches.schema.ts) · [batches.service.ts](../src/modules/academic/batches/batches.service.ts) · [batches.types.ts](../src/modules/academic/batches/batches.types.ts)

| Endpoint | Request validators | Response envelope / handler | Authentication, context and permissions |
| --- | --- | --- | --- |
| `GET /v1/institutes/:instituteId/batches` | `batchInstituteParamsSchema`, `listBatchesQuerySchema` | [200 `{ data: { batches }, pagination }`](../src/modules/academic/batches/batches.controller.ts#L26) | [Guards](../src/modules/academic/batches/batches.routes.ts#L64) |
| `GET /v1/institutes/:instituteId/batches/:batchId` | `batchParamsSchema` | [200 `{ data: { batch } }`](../src/modules/academic/batches/batches.controller.ts#L34) | [Guards](../src/modules/academic/batches/batches.routes.ts#L72) |
| `POST /v1/institutes/:instituteId/batches` | `batchInstituteParamsSchema`, `createBatchSchema` | [201 `{ data: { batch } }`](../src/modules/academic/batches/batches.controller.ts#L41) | [Guards](../src/modules/academic/batches/batches.routes.ts#L81) |
| `PATCH /v1/institutes/:instituteId/batches/:batchId` | `batchParamsSchema`, `updateBatchSchema` | [200 `{ data: { batch } }`](../src/modules/academic/batches/batches.controller.ts#L49) | [Guards](../src/modules/academic/batches/batches.routes.ts#L90) |
| `POST /v1/institutes/:instituteId/batches/:batchId/activate` | `batchParamsSchema` | [200 `{ data: { batch } }`](../src/modules/academic/batches/batches.controller.ts#L57) | [Guards](../src/modules/academic/batches/batches.routes.ts#L98) |
| `POST /v1/institutes/:instituteId/batches/:batchId/complete` | `batchParamsSchema` | [200 `{ data: { batch } }`](../src/modules/academic/batches/batches.controller.ts#L64) | [Guards](../src/modules/academic/batches/batches.routes.ts#L106) |
| `POST /v1/institutes/:instituteId/batches/:batchId/cancel` | `batchParamsSchema` | [200 `{ data: { batch } }`](../src/modules/academic/batches/batches.controller.ts#L71) | [Guards](../src/modules/academic/batches/batches.routes.ts#L114) |
| `POST /v1/institutes/:instituteId/batches/:batchId/archive` | `batchParamsSchema` | [200 `{ data: { batch } }`](../src/modules/academic/batches/batches.controller.ts#L78) | [Guards](../src/modules/academic/batches/batches.routes.ts#L122) |

## classrooms

[classrooms.repository.ts](../src/modules/academic/classrooms/classrooms.repository.ts) · [classrooms.schema.ts](../src/modules/academic/classrooms/classrooms.schema.ts) · [classrooms.service.ts](../src/modules/academic/classrooms/classrooms.service.ts) · [classrooms.types.ts](../src/modules/academic/classrooms/classrooms.types.ts)

| Endpoint | Request validators | Response envelope / handler | Authentication, context and permissions |
| --- | --- | --- | --- |
| `GET /v1/institutes/:instituteId/classrooms` | `classroomInstituteParamsSchema`, `listClassroomsQuerySchema` | [200 `{ data: { classrooms }, pagination }`](../src/modules/academic/classrooms/classrooms.controller.ts#L26) | [Guards](../src/modules/academic/classrooms/classrooms.routes.ts#L64) |
| `GET /v1/institutes/:instituteId/classrooms/:classroomId` | `classroomParamsSchema` | [200 `{ data: { classroom } }`](../src/modules/academic/classrooms/classrooms.controller.ts#L38) | [Guards](../src/modules/academic/classrooms/classrooms.routes.ts#L72) |
| `POST /v1/institutes/:instituteId/classrooms` | `classroomInstituteParamsSchema`, `createClassroomSchema` | [201 `{ data: { classroom } }`](../src/modules/academic/classrooms/classrooms.controller.ts#L45) | [Guards](../src/modules/academic/classrooms/classrooms.routes.ts#L81) |
| `PATCH /v1/institutes/:instituteId/classrooms/:classroomId` | `classroomParamsSchema`, `updateClassroomSchema` | [200 `{ data: { classroom } }`](../src/modules/academic/classrooms/classrooms.controller.ts#L53) | [Guards](../src/modules/academic/classrooms/classrooms.routes.ts#L90) |
| `POST /v1/institutes/:instituteId/classrooms/:classroomId/deactivate` | `classroomParamsSchema` | [200 `{ data: { classroom } }`](../src/modules/academic/classrooms/classrooms.controller.ts#L61) | [Guards](../src/modules/academic/classrooms/classrooms.routes.ts#L98) |
| `POST /v1/institutes/:instituteId/classrooms/:classroomId/reactivate` | `classroomParamsSchema` | [200 `{ data: { classroom } }`](../src/modules/academic/classrooms/classrooms.controller.ts#L68) | [Guards](../src/modules/academic/classrooms/classrooms.routes.ts#L106) |
| `POST /v1/institutes/:instituteId/classrooms/:classroomId/archive` | `classroomParamsSchema` | [200 `{ data: { classroom } }`](../src/modules/academic/classrooms/classrooms.controller.ts#L75) | [Guards](../src/modules/academic/classrooms/classrooms.routes.ts#L114) |

## courses

[courses.repository.ts](../src/modules/academic/courses/courses.repository.ts) · [courses.schema.ts](../src/modules/academic/courses/courses.schema.ts) · [courses.service.ts](../src/modules/academic/courses/courses.service.ts) · [courses.types.ts](../src/modules/academic/courses/courses.types.ts)

| Endpoint | Request validators | Response envelope / handler | Authentication, context and permissions |
| --- | --- | --- | --- |
| `GET /v1/institutes/:instituteId/courses` | `courseInstituteParamsSchema`, `listCoursesQuerySchema` | [200 `{ data: { courses }, pagination }`](../src/modules/academic/courses/courses.controller.ts#L32) | [Guards](../src/modules/academic/courses/courses.routes.ts#L65) |
| `GET /v1/institutes/:instituteId/courses/:courseId` | `courseParamsSchema` | [200 `{ data: { course } }`](../src/modules/academic/courses/courses.controller.ts#L40) | [Guards](../src/modules/academic/courses/courses.routes.ts#L73) |
| `POST /v1/institutes/:instituteId/courses` | `courseInstituteParamsSchema`, `createCourseSchema` | [201 `{ data: { course } }`](../src/modules/academic/courses/courses.controller.ts#L47) | [Guards](../src/modules/academic/courses/courses.routes.ts#L83) |
| `PATCH /v1/institutes/:instituteId/courses/:courseId` | `courseParamsSchema`, `updateCourseSchema` | [200 `{ data: { course } }`](../src/modules/academic/courses/courses.controller.ts#L55) | [Guards](../src/modules/academic/courses/courses.routes.ts#L91) |
| `POST /v1/institutes/:instituteId/courses/:courseId/deactivate` | `courseParamsSchema` | [200 `{ data: { course } }`](../src/modules/academic/courses/courses.controller.ts#L63) | [Guards](../src/modules/academic/courses/courses.routes.ts#L99) |
| `POST /v1/institutes/:instituteId/courses/:courseId/reactivate` | `courseParamsSchema` | [200 `{ data: { course } }`](../src/modules/academic/courses/courses.controller.ts#L70) | [Guards](../src/modules/academic/courses/courses.routes.ts#L107) |
| `POST /v1/institutes/:instituteId/courses/:courseId/archive` | `courseParamsSchema` | [200 `{ data: { course } }`](../src/modules/academic/courses/courses.controller.ts#L77) | [Guards](../src/modules/academic/courses/courses.routes.ts#L115) |
| `GET /v1/institutes/:instituteId/courses/:courseId/branches` | `courseParamsSchema` | [200 `{ data }`](../src/modules/academic/courses/courses.controller.ts#L84) | [Guards](../src/modules/academic/courses/courses.routes.ts#L125) |
| `PUT /v1/institutes/:instituteId/courses/:courseId/branches` | `courseParamsSchema`, `setCourseBranchesSchema` | [200 `{ data }`](../src/modules/academic/courses/courses.controller.ts#L91) | [Guards](../src/modules/academic/courses/courses.routes.ts#L133) |
| `PUT /v1/institutes/:instituteId/courses/:courseId/branches/:branchId` | `courseBranchParamsSchema`, `setCourseBranchPricingSchema` | [200 `{ data: { branch } }`](../src/modules/academic/courses/courses.controller.ts#L99) | [Guards](../src/modules/academic/courses/courses.routes.ts#L141) |
| `PATCH /v1/institutes/:instituteId/courses/:courseId/branches/:branchId` | `courseBranchParamsSchema`, `setCourseBranchPricingSchema` | [200 `{ data: { branch } }`](../src/modules/academic/courses/courses.controller.ts#L99) | [Guards](../src/modules/academic/courses/courses.routes.ts#L150) |
| `GET /v1/institutes/:instituteId/courses/:courseId/subjects` | `courseParamsSchema` | [200 `{ data }`](../src/modules/academic/courses/courses.controller.ts#L113) | [Guards](../src/modules/academic/courses/courses.routes.ts#L161) |
| `POST /v1/institutes/:instituteId/courses/:courseId/subjects` | `courseParamsSchema`, `assignCourseSubjectSchema` | [201 `{ data }`](../src/modules/academic/courses/courses.controller.ts#L120) | [Guards](../src/modules/academic/courses/courses.routes.ts#L169) |
| `PUT /v1/institutes/:instituteId/courses/:courseId/subjects/reorder` | `courseParamsSchema`, `reorderCourseSubjectsSchema` | [200 `{ data }`](../src/modules/academic/courses/courses.controller.ts#L128) | [Guards](../src/modules/academic/courses/courses.routes.ts#L177) |
| `PATCH /v1/institutes/:instituteId/courses/:courseId/subjects/reorder` | `courseParamsSchema`, `reorderCourseSubjectsSchema` | [200 `{ data }`](../src/modules/academic/courses/courses.controller.ts#L128) | [Guards](../src/modules/academic/courses/courses.routes.ts#L185) |
| `DELETE /v1/institutes/:instituteId/courses/:courseId/subjects/:subjectId` | `courseSubjectParamsSchema` | [200 `{ data }`](../src/modules/academic/courses/courses.controller.ts#L136) | [Guards](../src/modules/academic/courses/courses.routes.ts#L193) |

## professor-assignments

[professor-assignments.repository.ts](../src/modules/academic/professor-assignments/professor-assignments.repository.ts) · [professor-assignments.schema.ts](../src/modules/academic/professor-assignments/professor-assignments.schema.ts) · [professor-assignments.service.ts](../src/modules/academic/professor-assignments/professor-assignments.service.ts) · [professor-assignments.types.ts](../src/modules/academic/professor-assignments/professor-assignments.types.ts)

| Endpoint | Request validators | Response envelope / handler | Authentication, context and permissions |
| --- | --- | --- | --- |
| `GET /v1/institutes/:instituteId/professor-assignments` | `professorAssignmentsInstituteParamsSchema`, `listProfessorAssignmentsQuerySchema` | [200 `{ data: { assignments }, pagination }`](../src/modules/academic/professor-assignments/professor-assignments.controller.ts#L81) | [Guards](../src/modules/academic/professor-assignments/professor-assignments.routes.ts#L66) |
| `GET /v1/institutes/:instituteId/professor-assignments/:assignmentId` | `professorAssignmentParamsSchema` | [200 `{ data: { assignment } }`](../src/modules/academic/professor-assignments/professor-assignments.controller.ts#L119) | [Guards](../src/modules/academic/professor-assignments/professor-assignments.routes.ts#L77) |
| `POST /v1/institutes/:instituteId/professor-assignments` | `professorAssignmentsInstituteParamsSchema`, `createProfessorBatchAssignmentSchema` | [201 `{ data: { assignment } }`](../src/modules/academic/professor-assignments/professor-assignments.controller.ts#L126) | [Guards](../src/modules/academic/professor-assignments/professor-assignments.routes.ts#L88) |
| `PATCH /v1/institutes/:instituteId/professor-assignments/:assignmentId` | `professorAssignmentParamsSchema`, `updateProfessorBatchAssignmentSchema` | [200 `{ data: { assignment } }`](../src/modules/academic/professor-assignments/professor-assignments.controller.ts#L134) | [Guards](../src/modules/academic/professor-assignments/professor-assignments.routes.ts#L96) |
| `POST /v1/institutes/:instituteId/professor-assignments/:assignmentId/deactivate` | `professorAssignmentParamsSchema` | [200 `{ data: { assignment } }`](../src/modules/academic/professor-assignments/professor-assignments.controller.ts#L147) | [Guards](../src/modules/academic/professor-assignments/professor-assignments.routes.ts#L104) |
| `POST /v1/institutes/:instituteId/professor-assignments/:assignmentId/reactivate` | `professorAssignmentParamsSchema` | [200 `{ data: { assignment } }`](../src/modules/academic/professor-assignments/professor-assignments.controller.ts#L154) | [Guards](../src/modules/academic/professor-assignments/professor-assignments.routes.ts#L112) |
| `POST /v1/institutes/:instituteId/professor-assignments/:assignmentId/complete` | `professorAssignmentParamsSchema`, `completeProfessorBatchAssignmentSchema` | [200 `{ data: { assignment } }`](../src/modules/academic/professor-assignments/professor-assignments.controller.ts#L161) | [Guards](../src/modules/academic/professor-assignments/professor-assignments.routes.ts#L120) |
| `POST /v1/institutes/:instituteId/professor-assignments/:assignmentId/cancel` | `professorAssignmentParamsSchema` | [200 `{ data: { assignment } }`](../src/modules/academic/professor-assignments/professor-assignments.controller.ts#L174) | [Guards](../src/modules/academic/professor-assignments/professor-assignments.routes.ts#L128) |
| `GET /v1/institutes/:instituteId/professor-subjects` | `professorAssignmentsInstituteParamsSchema`, `listProfessorSubjectsQuerySchema` | [200 `{ data: { professor_subjects }, pagination }`](../src/modules/academic/professor-assignments/professor-assignments.controller.ts#L37) | [Guards](../src/modules/academic/professor-assignments/professor-assignments.routes.ts#L149) |
| `GET /v1/institutes/:instituteId/professors/:professorId/subjects` | `professorExpertiseParamsSchema` | [200 `{ data }`](../src/modules/academic/professor-assignments/professor-assignments.controller.ts#L49) | [Guards](../src/modules/academic/professor-assignments/professor-assignments.routes.ts#L173) |
| `POST /v1/institutes/:instituteId/professors/:professorId/subjects` | `professorExpertiseParamsSchema`, `assignProfessorSubjectSchema` | [201 `{ data }`](../src/modules/academic/professor-assignments/professor-assignments.controller.ts#L56) | [Guards](../src/modules/academic/professor-assignments/professor-assignments.routes.ts#L184) |
| `DELETE /v1/institutes/:instituteId/professors/:professorId/subjects/:subjectId` | `professorExpertiseSubjectParamsSchema` | [200 `{ data }`](../src/modules/academic/professor-assignments/professor-assignments.controller.ts#L69) | [Guards](../src/modules/academic/professor-assignments/professor-assignments.routes.ts#L192) |
| `GET /v1/institutes/:instituteId/professors/:professorId/assignments` | `professorExpertiseParamsSchema`, `listProfessorAssignmentsQuerySchema` | [200 `{ data: { professor_id: professorId, assignments }, pagination }`](../src/modules/academic/professor-assignments/professor-assignments.controller.ts#L93) | [Guards](../src/modules/academic/professor-assignments/professor-assignments.routes.ts#L200) |
| `GET /v1/institutes/:instituteId/batches/:batchId/professors` | `batchProfessorsParamsSchema`, `listProfessorAssignmentsQuerySchema` | [200 `{ data: { batch_id: batchId, assignments }, pagination }`](../src/modules/academic/professor-assignments/professor-assignments.controller.ts#L106) | [Guards](../src/modules/academic/professor-assignments/professor-assignments.routes.ts#L224) |

## sessions

[sessions.repository.ts](../src/modules/academic/sessions/sessions.repository.ts) · [sessions.schema.ts](../src/modules/academic/sessions/sessions.schema.ts) · [sessions.service.ts](../src/modules/academic/sessions/sessions.service.ts) · [sessions.types.ts](../src/modules/academic/sessions/sessions.types.ts)

| Endpoint | Request validators | Response envelope / handler | Authentication, context and permissions |
| --- | --- | --- | --- |
| `GET /v1/institutes/:instituteId/academic-sessions` | `sessionInstituteParamsSchema`, `listSessionsQuerySchema` | [200 `{ data: { sessions }, pagination }`](../src/modules/academic/sessions/sessions.controller.ts#L26) | [Guards](../src/modules/academic/sessions/sessions.routes.ts#L55) |
| `GET /v1/institutes/:instituteId/academic-sessions/:sessionId` | `sessionParamsSchema` | [200 `{ data: { session } }`](../src/modules/academic/sessions/sessions.controller.ts#L34) | [Guards](../src/modules/academic/sessions/sessions.routes.ts#L63) |
| `POST /v1/institutes/:instituteId/academic-sessions` | `sessionInstituteParamsSchema`, `createSessionSchema` | [201 `{ data: { session } }`](../src/modules/academic/sessions/sessions.controller.ts#L41) | [Guards](../src/modules/academic/sessions/sessions.routes.ts#L72) |
| `PATCH /v1/institutes/:instituteId/academic-sessions/:sessionId` | `sessionParamsSchema`, `updateSessionSchema` | [200 `{ data: { session } }`](../src/modules/academic/sessions/sessions.controller.ts#L49) | [Guards](../src/modules/academic/sessions/sessions.routes.ts#L80) |
| `POST /v1/institutes/:instituteId/academic-sessions/:sessionId/activate` | `sessionParamsSchema` | [200 `{ data: { session } }`](../src/modules/academic/sessions/sessions.controller.ts#L57) | [Guards](../src/modules/academic/sessions/sessions.routes.ts#L88) |
| `POST /v1/institutes/:instituteId/academic-sessions/:sessionId/complete` | `sessionParamsSchema` | [200 `{ data: { session } }`](../src/modules/academic/sessions/sessions.controller.ts#L64) | [Guards](../src/modules/academic/sessions/sessions.routes.ts#L96) |
| `POST /v1/institutes/:instituteId/academic-sessions/:sessionId/archive` | `sessionParamsSchema` | [200 `{ data: { session } }`](../src/modules/academic/sessions/sessions.controller.ts#L71) | [Guards](../src/modules/academic/sessions/sessions.routes.ts#L104) |

## subjects

[subjects.repository.ts](../src/modules/academic/subjects/subjects.repository.ts) · [subjects.schema.ts](../src/modules/academic/subjects/subjects.schema.ts) · [subjects.service.ts](../src/modules/academic/subjects/subjects.service.ts) · [subjects.types.ts](../src/modules/academic/subjects/subjects.types.ts)

| Endpoint | Request validators | Response envelope / handler | Authentication, context and permissions |
| --- | --- | --- | --- |
| `GET /v1/institutes/:instituteId/subjects` | `subjectInstituteParamsSchema`, `listSubjectsQuerySchema` | [200 `{ data: { subjects }, pagination }`](../src/modules/academic/subjects/subjects.controller.ts#L26) | [Guards](../src/modules/academic/subjects/subjects.routes.ts#L55) |
| `GET /v1/institutes/:instituteId/subjects/:subjectId` | `subjectParamsSchema` | [200 `{ data: { subject } }`](../src/modules/academic/subjects/subjects.controller.ts#L34) | [Guards](../src/modules/academic/subjects/subjects.routes.ts#L63) |
| `POST /v1/institutes/:instituteId/subjects` | `subjectInstituteParamsSchema`, `createSubjectSchema` | [201 `{ data: { subject } }`](../src/modules/academic/subjects/subjects.controller.ts#L41) | [Guards](../src/modules/academic/subjects/subjects.routes.ts#L72) |
| `PATCH /v1/institutes/:instituteId/subjects/:subjectId` | `subjectParamsSchema`, `updateSubjectSchema` | [200 `{ data: { subject } }`](../src/modules/academic/subjects/subjects.controller.ts#L49) | [Guards](../src/modules/academic/subjects/subjects.routes.ts#L80) |
| `POST /v1/institutes/:instituteId/subjects/:subjectId/deactivate` | `subjectParamsSchema` | [200 `{ data: { subject } }`](../src/modules/academic/subjects/subjects.controller.ts#L57) | [Guards](../src/modules/academic/subjects/subjects.routes.ts#L88) |
| `POST /v1/institutes/:instituteId/subjects/:subjectId/reactivate` | `subjectParamsSchema` | [200 `{ data: { subject } }`](../src/modules/academic/subjects/subjects.controller.ts#L64) | [Guards](../src/modules/academic/subjects/subjects.routes.ts#L96) |
| `POST /v1/institutes/:instituteId/subjects/:subjectId/archive` | `subjectParamsSchema` | [200 `{ data: { subject } }`](../src/modules/academic/subjects/subjects.controller.ts#L71) | [Guards](../src/modules/academic/subjects/subjects.routes.ts#L104) |

## institute-auth

[institute-auth.repository.ts](../src/modules/auth/institute/institute-auth.repository.ts) · [institute-auth.schema.ts](../src/modules/auth/institute/institute-auth.schema.ts) · [institute-auth.service.ts](../src/modules/auth/institute/institute-auth.service.ts) · [institute-auth.types.ts](../src/modules/auth/institute/institute-auth.types.ts)

| Endpoint | Request validators | Response envelope / handler | Authentication, context and permissions |
| --- | --- | --- | --- |
| `POST /v1/auth/institute/verify` | `verifySchema` | [200 `{ data: { account } }`](../src/modules/auth/institute/institute-auth.controller.ts#L47) | [Guards](../src/modules/auth/institute/institute-auth.routes.ts#L24) |
| `POST /v1/auth/institute/resend-verification` | `resendSchema` | [200 `{ data: { sent: true } }`](../src/modules/auth/institute/institute-auth.controller.ts#L53) | [Guards](../src/modules/auth/institute/institute-auth.routes.ts#L25) |
| `POST /v1/auth/institute/login` | `loginSchema` | [200 `{ data }`](../src/modules/auth/institute/institute-auth.controller.ts#L59) | [Guards](../src/modules/auth/institute/institute-auth.routes.ts#L26) |
| `POST /v1/auth/institute/refresh` | `refreshSchema` | [200 `{ data }`](../src/modules/auth/institute/institute-auth.controller.ts#L66) | [Guards](../src/modules/auth/institute/institute-auth.routes.ts#L27) |
| `POST /v1/auth/institute/logout` | No payload schema; see handler | [204 `no body`](../src/modules/auth/institute/institute-auth.controller.ts#L88) | [Guards](../src/modules/auth/institute/institute-auth.routes.ts#L29) |
| `POST /v1/auth/institute/switch` | `switchWorkspaceSchema` | [200 `{ data }`](../src/modules/auth/institute/institute-auth.controller.ts#L81) | [Guards](../src/modules/auth/institute/institute-auth.routes.ts#L30) |
| `GET /v1/auth/institute/me` | No payload schema; see handler | [200 `{ data: { account } }`](../src/modules/auth/institute/institute-auth.controller.ts#L95) | [Guards](../src/modules/auth/institute/institute-auth.routes.ts#L31) |
| `GET /v1/auth/institute/sessions` | No payload schema; see handler | [200 `{ data: { sessions } }`](../src/modules/auth/institute/institute-auth.controller.ts#L101) | [Guards](../src/modules/auth/institute/institute-auth.routes.ts#L32) |
| `DELETE /v1/auth/institute/sessions/:sessionId` | `sessionParamsSchema` | [204 `no body`](../src/modules/auth/institute/institute-auth.controller.ts#L107) | [Guards](../src/modules/auth/institute/institute-auth.routes.ts#L33) |
| `DELETE /v1/auth/institute/sessions` | `revokeSessionsQuerySchema` | [204 `no body`](../src/modules/auth/institute/institute-auth.controller.ts#L115) | [Guards](../src/modules/auth/institute/institute-auth.routes.ts#L34) |
| `POST /v1/auth/institute/change-password` | `changePasswordSchema` | [204 `no body`](../src/modules/auth/institute/institute-auth.controller.ts#L123) | [Guards](../src/modules/auth/institute/institute-auth.routes.ts#L35) |

## platform-auth

[platform-auth.repository.ts](../src/modules/auth/platform/platform-auth.repository.ts) · [platform-auth.schema.ts](../src/modules/auth/platform/platform-auth.schema.ts) · [platform-auth.service.ts](../src/modules/auth/platform/platform-auth.service.ts) · [platform-auth.types.ts](../src/modules/auth/platform/platform-auth.types.ts)

| Endpoint | Request validators | Response envelope / handler | Authentication, context and permissions |
| --- | --- | --- | --- |
| `POST /v1/auth/platform/onboarding/complete` | `platformOnboardingCompleteSchema` | [200 `{ data }`](../src/modules/auth/platform/platform-auth.controller.ts#L54) | [Guards](../src/modules/auth/platform/platform-auth.routes.ts#L28) |
| `POST /v1/auth/platform/mfa/enroll/confirm` | `platformMfaEnrollConfirmSchema` | [200 `{ data }`](../src/modules/auth/platform/platform-auth.controller.ts#L60) | [Guards](../src/modules/auth/platform/platform-auth.routes.ts#L29) |
| `POST /v1/auth/platform/login` | `platformLoginSchema` | [200 `{ data }`](../src/modules/auth/platform/platform-auth.controller.ts#L67) | [Guards](../src/modules/auth/platform/platform-auth.routes.ts#L30) |
| `POST /v1/auth/platform/mfa/verify` | `platformMfaVerifySchema` | [200 `{ data }`](../src/modules/auth/platform/platform-auth.controller.ts#L73) | [Guards](../src/modules/auth/platform/platform-auth.routes.ts#L31) |
| `POST /v1/auth/platform/refresh` | `platformRefreshSchema` | [200 `{ data }`](../src/modules/auth/platform/platform-auth.controller.ts#L80) | [Guards](../src/modules/auth/platform/platform-auth.routes.ts#L32) |
| `POST /v1/auth/platform/logout` | No payload schema; see handler | [204 `no body`](../src/modules/auth/platform/platform-auth.controller.ts#L95) | [Guards](../src/modules/auth/platform/platform-auth.routes.ts#L34) |
| `GET /v1/auth/platform/me` | No payload schema; see handler | [200 `{ data }`](../src/modules/auth/platform/platform-auth.controller.ts#L102) | [Guards](../src/modules/auth/platform/platform-auth.routes.ts#L35) |
| `GET /v1/auth/platform/sessions` | No payload schema; see handler | [200 `{ data: { sessions } }`](../src/modules/auth/platform/platform-auth.controller.ts#L108) | [Guards](../src/modules/auth/platform/platform-auth.routes.ts#L36) |
| `DELETE /v1/auth/platform/sessions/:sessionId` | `platformSessionParamsSchema` | [204 `no body`](../src/modules/auth/platform/platform-auth.controller.ts#L114) | [Guards](../src/modules/auth/platform/platform-auth.routes.ts#L37) |
| `DELETE /v1/auth/platform/sessions` | `platformRevokeSessionsQuerySchema` | [204 `no body`](../src/modules/auth/platform/platform-auth.controller.ts#L122) | [Guards](../src/modules/auth/platform/platform-auth.routes.ts#L38) |
| `POST /v1/auth/platform/change-password` | `platformChangePasswordSchema` | [204 `no body`](../src/modules/auth/platform/platform-auth.controller.ts#L130) | [Guards](../src/modules/auth/platform/platform-auth.routes.ts#L39) |

## platform-rbac

[platform-auth.repository.ts](../src/modules/auth/platform/platform-auth.repository.ts) · [platform-auth.schema.ts](../src/modules/auth/platform/platform-auth.schema.ts) · [platform-auth.service.ts](../src/modules/auth/platform/platform-auth.service.ts) · [platform-auth.types.ts](../src/modules/auth/platform/platform-auth.types.ts)

| Endpoint | Request validators | Response envelope / handler | Authentication, context and permissions |
| --- | --- | --- | --- |
| `GET /v1/platform/rbac/permissions` | No payload schema; see handler | [200 `{ data: { permissions } }`](../src/modules/auth/platform/platform-auth.controller.ts#L138) | [Guards](../src/modules/auth/platform/platform-rbac.routes.ts#L25) |
| `GET /v1/platform/rbac/roles` | No payload schema; see handler | [200 `{ data: { roles } }`](../src/modules/auth/platform/platform-auth.controller.ts#L144) | [Guards](../src/modules/auth/platform/platform-rbac.routes.ts#L30) |
| `POST /v1/platform/rbac/roles` | `createPlatformRoleSchema` | [201 `{ data: { role } }`](../src/modules/auth/platform/platform-auth.controller.ts#L150) | [Guards](../src/modules/auth/platform/platform-rbac.routes.ts#L35) |
| `PATCH /v1/platform/rbac/roles/:roleId` | `roleParamsSchema`, `updatePlatformRoleSchema` | [200 `{ data: { role } }`](../src/modules/auth/platform/platform-auth.controller.ts#L157) | [Guards](../src/modules/auth/platform/platform-rbac.routes.ts#L36) |
| `PUT /v1/platform/rbac/roles/:roleId/permissions` | `roleParamsSchema`, `setRolePermissionsSchema` | [200 `{ data: { role } }`](../src/modules/auth/platform/platform-auth.controller.ts#L165) | [Guards](../src/modules/auth/platform/platform-rbac.routes.ts#L41) |
| `POST /v1/platform/rbac/accounts` | `createPlatformAccountSchema` | [201 `{ data }`](../src/modules/auth/platform/platform-auth.controller.ts#L178) | [Guards](../src/modules/auth/platform/platform-rbac.routes.ts#L47) |
| `GET /v1/platform/rbac/accounts/:authId/roles` | `authParamsSchema` | [200 `{ data: { roles } }`](../src/modules/auth/platform/platform-auth.controller.ts#L188) | [Guards](../src/modules/auth/platform/platform-rbac.routes.ts#L52) |
| `PUT /v1/platform/rbac/accounts/:authId/roles` | `authParamsSchema`, `setAuthRolesSchema` | [200 `{ data: { roles } }`](../src/modules/auth/platform/platform-auth.controller.ts#L195) | [Guards](../src/modules/auth/platform/platform-rbac.routes.ts#L57) |

## branches

[branches.repository.ts](../src/modules/institutes/branches/branches.repository.ts) · [branches.schema.ts](../src/modules/institutes/branches/branches.schema.ts) · [branches.service.ts](../src/modules/institutes/branches/branches.service.ts) · [branches.types.ts](../src/modules/institutes/branches/branches.types.ts)

| Endpoint | Request validators | Response envelope / handler | Authentication, context and permissions |
| --- | --- | --- | --- |
| `GET /v1/institutes/:instituteId/branches` | `branchInstituteParamsSchema`, `listBranchesQuerySchema` | [200 `{ data: { branches }, pagination }`](../src/modules/institutes/branches/branches.controller.ts#L27) | [Guards](../src/modules/institutes/branches/branches.routes.ts#L27) |
| `GET /v1/institutes/:instituteId/branches/:branchId` | `branchParamsSchema` | [200 `{ data: { branch } }`](../src/modules/institutes/branches/branches.controller.ts#L35) | [Guards](../src/modules/institutes/branches/branches.routes.ts#L34) |
| `POST /v1/institutes/:instituteId/branches` | `branchInstituteParamsSchema`, `createBranchSchema` | [201 `{ data: { branch } }`](../src/modules/institutes/branches/branches.controller.ts#L42) | [Guards](../src/modules/institutes/branches/branches.routes.ts#L43) |
| `PATCH /v1/institutes/:instituteId/branches/:branchId` | `branchParamsSchema`, `updateBranchSchema` | [200 `{ data: { branch } }`](../src/modules/institutes/branches/branches.controller.ts#L50) | [Guards](../src/modules/institutes/branches/branches.routes.ts#L51) |
| `POST /v1/institutes/:instituteId/branches/:branchId/deactivate` | `branchParamsSchema`, `branchDefaultReplacementSchema` | [200 `{ data: { branch } }`](../src/modules/institutes/branches/branches.controller.ts#L58) | [Guards](../src/modules/institutes/branches/branches.routes.ts#L59) |
| `POST /v1/institutes/:instituteId/branches/:branchId/activate` | `branchParamsSchema` | [200 `{ data: { branch } }`](../src/modules/institutes/branches/branches.controller.ts#L66) | [Guards](../src/modules/institutes/branches/branches.routes.ts#L67) |
| `POST /v1/institutes/:instituteId/branches/:branchId/archive` | `branchParamsSchema`, `branchDefaultReplacementSchema` | [200 `{ data: { branch } }`](../src/modules/institutes/branches/branches.controller.ts#L73) | [Guards](../src/modules/institutes/branches/branches.routes.ts#L75) |
| `POST /v1/institutes/:instituteId/branches/:branchId/set-default` | `branchParamsSchema` | [200 `{ data: { branch } }`](../src/modules/institutes/branches/branches.controller.ts#L81) | [Guards](../src/modules/institutes/branches/branches.routes.ts#L83) |

## employees

[employees.repository.ts](../src/modules/institutes/employees/employees.repository.ts) · [employees.schema.ts](../src/modules/institutes/employees/employees.schema.ts) · [employees.service.ts](../src/modules/institutes/employees/employees.service.ts) · [employees.types.ts](../src/modules/institutes/employees/employees.types.ts)

| Endpoint | Request validators | Response envelope / handler | Authentication, context and permissions |
| --- | --- | --- | --- |
| `GET /v1/institutes/:instituteId/employees` | `employeeInstituteParamsSchema`, `listEmployeesQuerySchema` | [200 `{ data: { employees }, pagination }`](../src/modules/institutes/employees/employees.controller.ts#L27) | [Guards](../src/modules/institutes/employees/employees.routes.ts#L47) |
| `GET /v1/institutes/:instituteId/employees/:employeeId` | `employeeParamsSchema` | [200 `{ data: { employee } }`](../src/modules/institutes/employees/employees.controller.ts#L35) | [Guards](../src/modules/institutes/employees/employees.routes.ts#L55) |
| `POST /v1/institutes/:instituteId/employees` | `employeeInstituteParamsSchema`, `createEmployeeSchema` | [201 `{ data: { employee } }`](../src/modules/institutes/employees/employees.controller.ts#L42) | [Guards](../src/modules/institutes/employees/employees.routes.ts#L65) |
| `PATCH /v1/institutes/:instituteId/employees/:employeeId` | `employeeParamsSchema`, `updateEmployeeSchema` | [200 `{ data: { employee } }`](../src/modules/institutes/employees/employees.controller.ts#L50) | [Guards](../src/modules/institutes/employees/employees.routes.ts#L70) |
| `POST /v1/institutes/:instituteId/employees/:employeeId/deactivate` | `employeeParamsSchema` | [200 `{ data: { employee } }`](../src/modules/institutes/employees/employees.controller.ts#L58) | [Guards](../src/modules/institutes/employees/employees.routes.ts#L75) |
| `POST /v1/institutes/:instituteId/employees/:employeeId/reactivate` | `employeeParamsSchema` | [200 `{ data: { employee } }`](../src/modules/institutes/employees/employees.controller.ts#L65) | [Guards](../src/modules/institutes/employees/employees.routes.ts#L80) |
| `POST /v1/institutes/:instituteId/employees/:employeeId/terminate` | `employeeParamsSchema`, `terminateEmployeeSchema` | [200 `{ data: { employee } }`](../src/modules/institutes/employees/employees.controller.ts#L72) | [Guards](../src/modules/institutes/employees/employees.routes.ts#L85) |
| `POST /v1/institutes/:instituteId/employees/:employeeId/archive` | `employeeParamsSchema` | [200 `{ data: { employee } }`](../src/modules/institutes/employees/employees.controller.ts#L80) | [Guards](../src/modules/institutes/employees/employees.routes.ts#L90) |

## institutes

[institutes.repository.ts](../src/modules/institutes/institutes.repository.ts) · [institutes.schema.ts](../src/modules/institutes/institutes.schema.ts) · [institutes.service.ts](../src/modules/institutes/institutes.service.ts) · [institutes.types.ts](../src/modules/institutes/institutes.types.ts)

| Endpoint | Request validators | Response envelope / handler | Authentication, context and permissions |
| --- | --- | --- | --- |
| `POST /v1/institutes/register` | `registerInstituteSchema` | [201 `{ data }`](../src/modules/institutes/institutes.controller.ts#L27) | [Guards](../src/modules/institutes/institutes.routes.ts#L139) |
| `POST /v1/institutes/activate` | `activateSchema` | [200 `{ data }`](../src/modules/institutes/institutes.controller.ts#L33) | [Guards](../src/modules/institutes/institutes.routes.ts#L140) |
| `POST /v1/institutes/resend-activation` | `resendActivationSchema` | [200 `{ data: { sent: true } }`](../src/modules/institutes/institutes.controller.ts#L40) | [Guards](../src/modules/institutes/institutes.routes.ts#L141) |
| `GET /v1/institutes/onboarding/status` | No payload schema; see handler | [200 `{ data }`](../src/modules/institutes/institutes.controller.ts#L46) | [Guards](../src/modules/institutes/institutes.routes.ts#L154) |
| `POST /v1/institutes/:instituteId/setup` | `instituteIdParamsSchema`, `setupInstituteSchema` | [200 `{ data }`](../src/modules/institutes/institutes.controller.ts#L52) | [Guards](../src/modules/institutes/institutes.routes.ts#L155) |
| `GET /v1/institutes/:instituteId/entitlements` | `instituteIdParamsSchema` | [200 `{ data }`](../src/modules/institutes/institutes.routes.ts#L162) | [Guards](../src/modules/institutes/institutes.routes.ts#L158) |
| `GET /v1/institutes/:instituteId/usage` | `instituteIdParamsSchema` | [200 `{ data }`](../src/modules/institutes/institutes.routes.ts#L174) | [Guards](../src/modules/institutes/institutes.routes.ts#L169) |
| `POST /v1/institutes` | `createAdditionalInstituteSchema` | [201 `{ data }`](../src/modules/institutes/institutes.controller.ts#L60) | [Guards](../src/modules/institutes/institutes.routes.ts#L317) |
| `GET /v1/institutes` | `listInstitutesQuerySchema` | [200 `{ data: { institutes }, pagination }`](../src/modules/institutes/institutes.controller.ts#L67) | [Guards](../src/modules/institutes/institutes.routes.ts#L318) |
| `GET /v1/institutes/:instituteId` | `instituteIdParamsSchema` | [200 `{ data: { institute } }`](../src/modules/institutes/institutes.controller.ts#L78) | [Guards](../src/modules/institutes/institutes.routes.ts#L319) |
| `PATCH /v1/institutes/:instituteId` | `instituteIdParamsSchema`, `updateInstituteSchema` | [200 `{ data: { institute } }`](../src/modules/institutes/institutes.controller.ts#L85) | [Guards](../src/modules/institutes/institutes.routes.ts#L320) |

## members

[members.repository.ts](../src/modules/institutes/members/members.repository.ts) · [members.schema.ts](../src/modules/institutes/members/members.schema.ts) · [members.service.ts](../src/modules/institutes/members/members.service.ts) · [members.types.ts](../src/modules/institutes/members/members.types.ts)

| Endpoint | Request validators | Response envelope / handler | Authentication, context and permissions |
| --- | --- | --- | --- |
| `GET /v1/institutes/:instituteId/members` | `memberInstituteParamsSchema`, `listMembersQuerySchema` | [200 `{ data: { members }, pagination }`](../src/modules/institutes/members/members.controller.ts#L32) | [Guards](../src/modules/institutes/members/members.routes.ts#L50) |
| `GET /v1/institutes/:instituteId/members/:memberId` | `memberParamsSchema` | [200 `{ data: { member } }`](../src/modules/institutes/members/members.controller.ts#L40) | [Guards](../src/modules/institutes/members/members.routes.ts#L58) |
| `GET /v1/institutes/:instituteId/invitations` | `memberInstituteParamsSchema`, `listInvitationsQuerySchema` | [200 `{ data: { invitations }, pagination }`](../src/modules/institutes/members/members.controller.ts#L84) | [Guards](../src/modules/institutes/members/members.routes.ts#L66) |
| `POST /v1/institutes/:instituteId/members` | `memberInstituteParamsSchema`, `createMemberSchema` | [201 `{ data: { member } }`](../src/modules/institutes/members/members.controller.ts#L47) | [Guards](../src/modules/institutes/members/members.routes.ts#L76) |
| `PATCH /v1/institutes/:instituteId/members/:memberId` | `memberParamsSchema`, `updateMemberSchema` | [200 `{ data: { member } }`](../src/modules/institutes/members/members.controller.ts#L55) | [Guards](../src/modules/institutes/members/members.routes.ts#L81) |
| `POST /v1/institutes/:instituteId/members/:memberId/deactivate` | `memberParamsSchema` | [200 `{ data: { member } }`](../src/modules/institutes/members/members.controller.ts#L63) | [Guards](../src/modules/institutes/members/members.routes.ts#L86) |
| `POST /v1/institutes/:instituteId/members/:memberId/reactivate` | `memberParamsSchema` | [200 `{ data: { member } }`](../src/modules/institutes/members/members.controller.ts#L70) | [Guards](../src/modules/institutes/members/members.routes.ts#L91) |
| `POST /v1/institutes/:instituteId/members/:memberId/archive` | `memberParamsSchema` | [200 `{ data: { member } }`](../src/modules/institutes/members/members.controller.ts#L77) | [Guards](../src/modules/institutes/members/members.routes.ts#L96) |
| `POST /v1/institutes/:instituteId/members/:memberId/invite` | `memberParamsSchema`, `inviteMemberSchema` | [201 `{ data: { invitation } }`](../src/modules/institutes/members/members.controller.ts#L96) | [Guards](../src/modules/institutes/members/members.routes.ts#L103) |
| `POST /v1/institutes/:instituteId/invitations/:invitationId/resend` | `invitationParamsSchema` | [200 `{ data: { invitation } }`](../src/modules/institutes/members/members.controller.ts#L104) | [Guards](../src/modules/institutes/members/members.routes.ts#L108) |
| `POST /v1/institutes/:instituteId/invitations/:invitationId/revoke` | `invitationParamsSchema` | [200 `{ data: { invitation } }`](../src/modules/institutes/members/members.controller.ts#L111) | [Guards](../src/modules/institutes/members/members.routes.ts#L113) |
| `POST /v1/institutes/invitations/inspect` | `inspectInvitationSchema` | [200 `{ data }`](../src/modules/institutes/members/members.controller.ts#L118) | [Guards](../src/modules/institutes/members/members.routes.ts#L148) |
| `POST /v1/institutes/invitations/accept` | `acceptInvitationSchema` | [200 `{ data }`](../src/modules/institutes/members/members.controller.ts#L124) | [Guards](../src/modules/institutes/members/members.routes.ts#L149) |

## professors

[professors.repository.ts](../src/modules/institutes/professors/professors.repository.ts) · [professors.schema.ts](../src/modules/institutes/professors/professors.schema.ts) · [professors.service.ts](../src/modules/institutes/professors/professors.service.ts) · [professors.types.ts](../src/modules/institutes/professors/professors.types.ts)

| Endpoint | Request validators | Response envelope / handler | Authentication, context and permissions |
| --- | --- | --- | --- |
| `GET /v1/institutes/:instituteId/professors` | `professorInstituteParamsSchema`, `listProfessorsQuerySchema` | [200 `{ data: { professors }, pagination }`](../src/modules/institutes/professors/professors.controller.ts#L26) | [Guards](../src/modules/institutes/professors/professors.routes.ts#L47) |
| `GET /v1/institutes/:instituteId/professors/:professorId` | `professorParamsSchema` | [200 `{ data: { professor } }`](../src/modules/institutes/professors/professors.controller.ts#L34) | [Guards](../src/modules/institutes/professors/professors.routes.ts#L55) |
| `POST /v1/institutes/:instituteId/professors` | `professorInstituteParamsSchema`, `createProfessorSchema` | [201 `{ data: { professor } }`](../src/modules/institutes/professors/professors.controller.ts#L41) | [Guards](../src/modules/institutes/professors/professors.routes.ts#L65) |
| `PATCH /v1/institutes/:instituteId/professors/:professorId` | `professorParamsSchema`, `updateProfessorSchema` | [200 `{ data: { professor } }`](../src/modules/institutes/professors/professors.controller.ts#L49) | [Guards](../src/modules/institutes/professors/professors.routes.ts#L70) |
| `POST /v1/institutes/:instituteId/professors/:professorId/deactivate` | `professorParamsSchema` | [200 `{ data: { professor } }`](../src/modules/institutes/professors/professors.controller.ts#L57) | [Guards](../src/modules/institutes/professors/professors.routes.ts#L75) |
| `POST /v1/institutes/:instituteId/professors/:professorId/reactivate` | `professorParamsSchema` | [200 `{ data: { professor } }`](../src/modules/institutes/professors/professors.controller.ts#L64) | [Guards](../src/modules/institutes/professors/professors.routes.ts#L80) |
| `POST /v1/institutes/:instituteId/professors/:professorId/archive` | `professorParamsSchema` | [200 `{ data: { professor } }`](../src/modules/institutes/professors/professors.controller.ts#L71) | [Guards](../src/modules/institutes/professors/professors.routes.ts#L85) |

## institute-rbac

[institute-rbac.repository.ts](../src/modules/institutes/rbac/institute-rbac.repository.ts) · [institute-rbac.schema.ts](../src/modules/institutes/rbac/institute-rbac.schema.ts) · [institute-rbac.service.ts](../src/modules/institutes/rbac/institute-rbac.service.ts) · [institute-rbac.types.ts](../src/modules/institutes/rbac/institute-rbac.types.ts)

| Endpoint | Request validators | Response envelope / handler | Authentication, context and permissions |
| --- | --- | --- | --- |
| `GET /v1/institutes/:instituteId/me/authorization` | `rbacInstituteParamsSchema` | [200 `{ data }`](../src/modules/institutes/rbac/institute-rbac.controller.ts#L117) | [Guards](../src/modules/institutes/rbac/institute-rbac.routes.ts#L32) |
| `GET /v1/institutes/:instituteId/permissions` | `rbacInstituteParamsSchema` | [200 `{ data }`](../src/modules/institutes/rbac/institute-rbac.controller.ts#L59) | [Guards](../src/modules/institutes/rbac/institute-rbac.routes.ts#L35) |
| `GET /v1/institutes/:instituteId/roles` | `rbacInstituteParamsSchema`, `listRolesQuerySchema` | [200 `{ data: { roles } }`](../src/modules/institutes/rbac/institute-rbac.controller.ts#L66) | [Guards](../src/modules/institutes/rbac/institute-rbac.routes.ts#L42) |
| `GET /v1/institutes/:instituteId/roles/:roleId` | `rbacRoleParamsSchema` | [200 `{ data: { role } }`](../src/modules/institutes/rbac/institute-rbac.controller.ts#L74) | [Guards](../src/modules/institutes/rbac/institute-rbac.routes.ts#L49) |
| `POST /v1/institutes/:instituteId/roles` | `rbacInstituteParamsSchema`, `createInstituteRoleSchema` | [201 `{ data: { role } }`](../src/modules/institutes/rbac/institute-rbac.controller.ts#L81) | [Guards](../src/modules/institutes/rbac/institute-rbac.routes.ts#L58) |
| `PATCH /v1/institutes/:instituteId/roles/:roleId` | `rbacRoleParamsSchema`, `updateInstituteRoleSchema` | [200 `{ data: { role } }`](../src/modules/institutes/rbac/institute-rbac.controller.ts#L89) | [Guards](../src/modules/institutes/rbac/institute-rbac.routes.ts#L66) |
| `PUT /v1/institutes/:instituteId/roles/:roleId/permissions` | `rbacRoleParamsSchema`, `setRolePermissionsSchema` | [200 `{ data: { role } }`](../src/modules/institutes/rbac/institute-rbac.controller.ts#L97) | [Guards](../src/modules/institutes/rbac/institute-rbac.routes.ts#L74) |
| `POST /v1/institutes/:instituteId/roles/:roleId/archive` | `rbacRoleParamsSchema` | [200 `{ data: { role } }`](../src/modules/institutes/rbac/institute-rbac.controller.ts#L110) | [Guards](../src/modules/institutes/rbac/institute-rbac.routes.ts#L82) |
| `GET /v1/institutes/:instituteId/members/:memberId/roles` | `rbacMemberParamsSchema` | [200 `{ data: { institute_id: authz.institute_id, member_id: authz.member_id, member_status: authz.member_status, is_owner: authz.is_owner, roles: authz.roles, }, }`](../src/modules/institutes/rbac/institute-rbac.controller.ts#L124) | [Guards](../src/modules/institutes/rbac/institute-rbac.routes.ts#L92) |
| `GET /v1/institutes/:instituteId/members/:memberId/permissions` | `rbacMemberParamsSchema` | [200 `{ data }`](../src/modules/institutes/rbac/institute-rbac.controller.ts#L182) | [Guards](../src/modules/institutes/rbac/institute-rbac.routes.ts#L93) |
| `PUT /v1/institutes/:instituteId/members/:memberId/roles` | `rbacMemberParamsSchema`, `setMemberRolesSchema` | [200 `{ data }`](../src/modules/institutes/rbac/institute-rbac.controller.ts#L144) | [Guards](../src/modules/institutes/rbac/institute-rbac.routes.ts#L99) |
| `POST /v1/institutes/:instituteId/members/:memberId/roles` | `rbacMemberParamsSchema`, `assignMemberRoleSchema` | [200 `{ data }`](../src/modules/institutes/rbac/institute-rbac.controller.ts#L157) | [Guards](../src/modules/institutes/rbac/institute-rbac.routes.ts#L107) |
| `DELETE /v1/institutes/:instituteId/members/:memberId/roles/:roleId` | `rbacMemberRoleParamsSchema` | [200 `{ data }`](../src/modules/institutes/rbac/institute-rbac.controller.ts#L170) | [Guards](../src/modules/institutes/rbac/institute-rbac.routes.ts#L115) |
| `GET /v1/institutes/:instituteId/members/:memberId/branches` | `rbacMemberParamsSchema` | [200 `{ data }`](../src/modules/institutes/rbac/institute-rbac.controller.ts#L194) | [Guards](../src/modules/institutes/rbac/institute-rbac.routes.ts#L125) |
| `PUT /v1/institutes/:instituteId/members/:memberId/branches` | `rbacMemberParamsSchema`, `setMemberBranchAccessSchema` | [200 `{ data }`](../src/modules/institutes/rbac/institute-rbac.controller.ts#L211) | [Guards](../src/modules/institutes/rbac/institute-rbac.routes.ts#L131) |

## plans

[plans.repository.ts](../src/modules/platform/plans/plans.repository.ts) · [plans.schema.ts](../src/modules/platform/plans/plans.schema.ts) · [plans.service.ts](../src/modules/platform/plans/plans.service.ts) · [plans.types.ts](../src/modules/platform/plans/plans.types.ts)

| Endpoint | Request validators | Response envelope / handler | Authentication, context and permissions |
| --- | --- | --- | --- |
| `GET /v1/platform/plans` | `listPlansQuerySchema` | [200 `{ data: { plans }, pagination }`](../src/modules/platform/plans/plans.controller.ts#L30) | [Guards](../src/modules/platform/plans/plans.routes.ts#L27) |
| `POST /v1/platform/plans` | `createPlanSchema` | [201 `{ data: { plan } }`](../src/modules/platform/plans/plans.controller.ts#L36) | [Guards](../src/modules/platform/plans/plans.routes.ts#L28) |
| `GET /v1/platform/plans/:planId` | `planParamsSchema` | [200 `{ data: { plan } }`](../src/modules/platform/plans/plans.controller.ts#L42) | [Guards](../src/modules/platform/plans/plans.routes.ts#L29) |
| `PATCH /v1/platform/plans/:planId` | `planParamsSchema`, `updatePlanSchema` | [200 `{ data: { plan } }`](../src/modules/platform/plans/plans.controller.ts#L48) | [Guards](../src/modules/platform/plans/plans.routes.ts#L30) |
| `POST /v1/platform/plans/:planId/versions` | `planParamsSchema`, `createPlanVersionSchema` | [201 `{ data: { version } }`](../src/modules/platform/plans/plans.controller.ts#L55) | [Guards](../src/modules/platform/plans/plans.routes.ts#L32) |
| `PATCH /v1/platform/plans/:planId/versions/:versionId` | `planVersionParamsSchema`, `updateDraftPlanVersionSchema` | [200 `{ data: { version } }`](../src/modules/platform/plans/plans.controller.ts#L62) | [Guards](../src/modules/platform/plans/plans.routes.ts#L33) |
| `PUT /v1/platform/plans/:planId/versions/:versionId/entitlements` | `planVersionParamsSchema`, `setVersionEntitlementsSchema` | [200 `{ data: { version } }`](../src/modules/platform/plans/plans.controller.ts#L69) | [Guards](../src/modules/platform/plans/plans.routes.ts#L34) |
| `POST /v1/platform/plans/:planId/versions/:versionId/publish` | `planVersionParamsSchema`, `publishPlanVersionSchema` | [200 `{ data: { version } }`](../src/modules/platform/plans/plans.controller.ts#L76) | [Guards](../src/modules/platform/plans/plans.routes.ts#L35) |
| `POST /v1/platform/plans/:planId/versions/:versionId/retire` | `planVersionParamsSchema` | [200 `{ data: { version } }`](../src/modules/platform/plans/plans.controller.ts#L83) | [Guards](../src/modules/platform/plans/plans.routes.ts#L36) |
| `POST /v1/platform/plans/:planId/versions/:versionId/archive` | `planVersionParamsSchema` | [200 `{ data: { version } }`](../src/modules/platform/plans/plans.controller.ts#L83) | [Guards](../src/modules/platform/plans/plans.routes.ts#L37) |
| `GET /v1/platform/features` | `listFeaturesQuerySchema` | [200 `{ data: { features }, pagination }`](../src/modules/platform/plans/plans.controller.ts#L89) | [Guards](../src/modules/platform/plans/plans.routes.ts#L50) |
| `POST /v1/platform/features` | `createFeatureSchema` | [201 `{ data: { feature } }`](../src/modules/platform/plans/plans.controller.ts#L95) | [Guards](../src/modules/platform/plans/plans.routes.ts#L51) |
| `PATCH /v1/platform/features/:featureId` | `featureParamsSchema`, `updateFeatureSchema` | [200 `{ data: { feature } }`](../src/modules/platform/plans/plans.controller.ts#L101) | [Guards](../src/modules/platform/plans/plans.routes.ts#L52) |
| `GET /v1/plans` | `listPublicPlansQuerySchema` | [200 `{ data: { plans } }`](../src/modules/platform/plans/plans.controller.ts#L108) | [Guards](../src/modules/platform/plans/plans.routes.ts#L66) |
| `GET /v1/plans/:planCode` | `publicPlanParamsSchema`, `listPublicPlansQuerySchema` | [200 `{ data: { plan } }`](../src/modules/platform/plans/plans.controller.ts#L114) | [Guards](../src/modules/platform/plans/plans.routes.ts#L67) |

## subscriptions

[subscriptions.repository.ts](../src/modules/platform/subscriptions/subscriptions.repository.ts) · [subscriptions.schema.ts](../src/modules/platform/subscriptions/subscriptions.schema.ts) · [subscriptions.service.ts](../src/modules/platform/subscriptions/subscriptions.service.ts) · [subscriptions.types.ts](../src/modules/platform/subscriptions/subscriptions.types.ts)

| Endpoint | Request validators | Response envelope / handler | Authentication, context and permissions |
| --- | --- | --- | --- |
| `GET /v1/subscriptions/current` | No payload schema; see handler | [200 `{ data }`](../src/modules/platform/subscriptions/subscriptions.controller.ts#L39) | [Guards](../src/modules/platform/subscriptions/subscriptions.routes.ts#L36) |
| `GET /v1/subscriptions/history` | `listHistoryQuerySchema` | [200 `{ data: { subscriptions }, pagination }`](../src/modules/platform/subscriptions/subscriptions.controller.ts#L49) | [Guards](../src/modules/platform/subscriptions/subscriptions.routes.ts#L37) |
| `GET /v1/subscriptions/entitlements` | No payload schema; see handler | [200 `{ data }`](../src/modules/platform/subscriptions/subscriptions.controller.ts#L61) | [Guards](../src/modules/platform/subscriptions/subscriptions.routes.ts#L38) |
| `GET /v1/subscriptions/usage` | No payload schema; see handler | [200 `{ data }`](../src/modules/platform/subscriptions/subscriptions.controller.ts#L71) | [Guards](../src/modules/platform/subscriptions/subscriptions.routes.ts#L39) |
| `GET /v1/platform/subscriptions` | `listSubscriptionsQuerySchema` | [200 `{ data: { subscriptions }, pagination }`](../src/modules/platform/subscriptions/subscriptions.controller.ts#L82) | [Guards](../src/modules/platform/subscriptions/subscriptions.routes.ts#L58) |
| `POST /v1/platform/subscriptions` | `activateSubscriptionSchema` | [201 `{ data: { subscription } }`](../src/modules/platform/subscriptions/subscriptions.controller.ts#L114) | [Guards](../src/modules/platform/subscriptions/subscriptions.routes.ts#L59) |
| `POST /v1/platform/subscriptions/lifecycle/sync` | `syncLifecycleSchema` | [200 `{ data: result }`](../src/modules/platform/subscriptions/subscriptions.controller.ts#L142) | [Guards](../src/modules/platform/subscriptions/subscriptions.routes.ts#L60) |
| `GET /v1/platform/subscriptions/:subscriptionId` | `subscriptionParamsSchema` | [200 `{ data }`](../src/modules/platform/subscriptions/subscriptions.controller.ts#L91) | [Guards](../src/modules/platform/subscriptions/subscriptions.routes.ts#L62) |
| `POST /v1/platform/subscriptions/:subscriptionId/renew` | `subscriptionParamsSchema`, `renewSubscriptionSchema` | [201 `{ data: { subscription } }`](../src/modules/platform/subscriptions/subscriptions.controller.ts#L120) | [Guards](../src/modules/platform/subscriptions/subscriptions.routes.ts#L63) |
| `POST /v1/platform/subscriptions/:subscriptionId/cancel` | `subscriptionParamsSchema`, `cancelSubscriptionSchema` | [200 `{ data: { subscription } }`](../src/modules/platform/subscriptions/subscriptions.controller.ts#L131) | [Guards](../src/modules/platform/subscriptions/subscriptions.routes.ts#L64) |
| `GET /v1/platform/subscriptions/:subscriptionId/overrides` | `subscriptionParamsSchema` | [200 `{ data: { overrides } }`](../src/modules/platform/subscriptions/subscriptions.controller.ts#L148) | [Guards](../src/modules/platform/subscriptions/subscriptions.routes.ts#L66) |
| `PUT /v1/platform/subscriptions/:subscriptionId/overrides/:featureId` | `overrideParamsSchema`, `upsertOverrideSchema` | [200 `{ data: { override } }`](../src/modules/platform/subscriptions/subscriptions.controller.ts#L154) | [Guards](../src/modules/platform/subscriptions/subscriptions.routes.ts#L67) |
| `DELETE /v1/platform/subscriptions/:subscriptionId/overrides/:featureId` | `overrideParamsSchema`, `deleteOverrideSchema` | [204 `no body`](../src/modules/platform/subscriptions/subscriptions.controller.ts#L166) | [Guards](../src/modules/platform/subscriptions/subscriptions.routes.ts#L68) |
| `GET /v1/platform/owners/:ownerAuthId/subscription` | `ownerParamsSchema` | [200 `{ data }`](../src/modules/platform/subscriptions/subscriptions.controller.ts#L97) | [Guards](../src/modules/platform/subscriptions/subscriptions.routes.ts#L85) |
| `GET /v1/platform/owners/:ownerAuthId/subscriptions` | `ownerParamsSchema`, `listHistoryQuerySchema` | [200 `{ data: { subscriptions }, pagination }`](../src/modules/platform/subscriptions/subscriptions.controller.ts#L103) | [Guards](../src/modules/platform/subscriptions/subscriptions.routes.ts#L86) |


