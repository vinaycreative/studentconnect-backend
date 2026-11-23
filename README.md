# Universal Agentic Express + Supabase Starter

A **minimal runnable foundation**, not a sample product or preconfigured multi-tenant SaaS. The backend workflow is portable across Claude, Codex, Cursor, Gemini/Antigravity and other coding agents by using `AGENTS.md` as the shared contract (with tiny tool adapters). Agent adherence is not guaranteed; review diffs and run tests.

## Start
```bash
npm install
cp .env.example .env
npm run dev
```
`GET /health` runs without Supabase credentials. To enable `GET /v1/me`, set `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` (legacy anon key is also usable for that variable) and provide a valid bearer access token. Do not place a service-role key in this project unless a privileged use case has been explicitly designed and reviewed.

## Commands
```bash
npm run dev         # watch server
npm run typecheck
npm run lint
npm test
npm run build
npm run start
```

## Workflow for a fresh project
1. Open in your preferred coding agent; tell it to follow `AGENTS.md`.
2. Describe the product and ask for **Project Understanding**. The agent fills `docs/PROJECT.md` and `docs/STATE.md`, recording substantial decisions.
3. Approve needed technical choices. Run foundation/readiness checks; introduce business modules one feature at a time.
4. When switching models, the next agent reads `docs/STATE.md` and checks the code and Git diff before continuing.

The context router in `AGENTS.md` points to only relevant documentation. The small starter ships without domain tables, tenancy policy, task automation frameworks, Redis, workers, or arbitrary roles.

## Runtime examples
- `src/modules/identity/identity.routes.ts`: optional authenticated endpoint; middleware verifies bearer token with Supabase Auth.
- `src/shared/supabase.ts`: per-user RLS-scoped client factory for **future repositories**, not a global admin client.
- `supabase/migrations/`: empty until a real schema is approved.

## Safety notes
- A valid bearer token establishes identity, **not** authorization to arbitrary records.
- Real RLS isolation tests require a test Supabase project. This starter cannot prove database policies without a project and schema.
- Deployment requires environment-specific CORS, trusted-proxy, rate limiting and operational choices; do not infer production readiness from a passing smoke test.

## Dependency reproducibility
The archive does not contain `package-lock.json` because package registry access was unavailable during generation. After `npm install`, commit the generated lockfile and change CI's install step to `npm ci` before production use. Dependency installation, typechecking and runtime tests have **not** been verified in this environment.
