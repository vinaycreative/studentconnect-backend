# BE-16 — Examination Attempts, Answer Submission & Automatic Evaluation

- **Status:** In progress; database foundation, CRM configuration routes, and deterministic evaluator implemented. Student APIs and transactional attempt lifecycle remain incomplete.
- **Branch:** `dev` (creating a feature branch was denied by filesystem permissions).

## Verified starting point

The repository did not contain the BE-15 implementation referenced in the task: no online configuration, question bank, published snapshots, attempts, or Student Portal authentication. BE-11 through BE-13 offline schema and API were present. BE-16 therefore began by adding the missing schema foundation in forward migrations; this does not assert that BE-15 was previously implemented.

## Implemented in this slice

- Migration `20261217200000_be16_online_exam_attempts.sql`: specified student auth/session persistence, profile auth linkage, online exam configuration fields, institute question bank, immutable exam question snapshot storage, attempt and answer storage, indexes and initial RLS.
- Migration `20261217200001_be16_exam_question_publishing.sql`: draft question-to-paper assignment and atomic snapshot + existing roster schedule RPC.
- Migration `20261217200002_be16_exam_configuration_rpc.sql`: online exam configuration and question assignment RPCs.
- `src/modules/academic/exam-attempts/evaluation.ts`: deterministic exact-set MCQ evaluation, configurable negative marks, unanswered scoring, subject summaries, and percentages.
- Institute CRM routes for question-bank listing/creation, online configuration, paper question assignment, and online publication.
- `src/middleware/student-auth.middleware.ts`: validates student-scoped JWT issuer/actor claims and persisted sessions; it does not issue credentials.
- `src/middleware/student-auth.middleware.ts`: validates student-scoped JWT claims and persisted session.
- Evaluation unit tests in `tests/exam-attempt-evaluation.unit.test.ts`.

All three migrations applied to local Supabase and generated types synchronized. Existing offline paths were not modified in this slice.

## Remaining work / blockers

- The task is **not complete**: no student sign-in/account activation flow issues student JWTs; no discovery/start/resume/answer/submit/history/expiry API routes exist; expiry is not finalized without reconnection; student attempt records are not integrated with official competitive result rows; result visibility projections and answer key protections are not end-to-end tested.
- Attempts and evaluation remain schema-only beyond the pure evaluator. Do not expose these tables directly to student clients.
- Current snapshot and attempt tables have no transactional start/save/submit evaluator RPCs. Direct table grants are insufficient for the required safe lifecycle; implement narrowly-scoped RPCs and remove any unnecessary direct writes before exposing routes.
- The schema permits profile-to-auth linking but does not implement a verified linking workflow. The Student Portal remains out of scope; authentication backend operations are still required.
- Migration `20261217200000` declares `chk_academic_exams_*` constraints without idempotent guards. The migration is applied locally once; forward correction is needed if clean migration replay shows constraint/name conflicts.

## Verification so far

- Local migrations `20261217200000`–`20261217200002`: applied successfully using local Supabase, without reset or remote access.
- Supabase types: regenerated from local database.
- Focused evaluator unit tests: 2 passed.
- Typecheck, lint and production build: passed.
- Offline regression integration: 7 tests passed across BE-11 and BE-12.
- No online attempt concurrency or end-to-end tests yet.

## Next

Implement server-authoritative transactional RPCs for discovery eligibility, start/resume, answer upsert/version checks, submission/evaluation and expiry; wire student-auth lifecycle and student routes; add CRM question-bank and exam configuration APIs; integrate competitive results without changing offline semantics; add integration and concurrency verification.
