# Backend Agent Contract

This repository, not chat history, is the durable source of project context. Works with any code-capable agent; tool-specific instructions must not create divergent rules.

## Every session (small context)
1. Read `docs/STATE.md` and the **Core rules** section of `docs/AI_RULES.md`.
2. Inspect `git status --short`, branch, and relevant source before believing progress notes. Never overwrite unrelated work.
3. Classify the task and load only the context below. Load additional sections when dependencies or risk require it.

## Context router
| Task | Read next |
| --- | --- |
| New project / foundation | `docs/PROJECT.md`, `docs/WORKFLOW.md` §Bootstrap, `docs/ARCHITECTURE.md` |
| New API/module | `docs/ARCHITECTURE.md` §Modules and §HTTP, `docs/WORKFLOW.md` §Feature; active `docs/features/<slug>.md` if any |
| Bug / small change | Affected code + tests; `docs/WORKFLOW.md` §Task size; relevant `docs/ARCHITECTURE.md` section if boundary involved |
| Database, RLS, auth, permissions | `docs/ARCHITECTURE.md` §Data and §Security; `docs/AI_RULES.md` §Protected changes; relevant migrations |
| Jobs, concurrency, integrations | `docs/ARCHITECTURE.md` §Async and §External integrations; affected code |
| Architecture / dependencies | `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`, `docs/WORKFLOW.md` §Protected changes |
| Resume / finish | `docs/STATE.md`, active feature doc if listed, Git diff; `docs/WORKFLOW.md` §Handoff |

## Never
- Invent requirements or claim unrun checks passed.
- Bypass authorization/RLS, commit secrets, or silently change public contracts.
- Add boilerplate files, libraries, queues, or layers without a demonstrated need.
- Apply destructive/production DB changes or deploy without explicit approval.

Prefer smallest correct change. If project documents conflict with real code, explain and reconcile; do not silently choose. Record lasting decisions in `docs/DECISIONS.md`, active work in `docs/STATE.md`.
