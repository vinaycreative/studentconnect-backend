# COM-PA-01 — Platform Communication API Synchronization & Capability Audit

- **Status:** Complete (documentation audit only)
- **Scope:** Backend source audit and Platform Administration API handoff. No frontend or backend behavior changed.

## Findings

- Platform routes share platform administrator authentication and explicit permission checks. Read access is `communication.platform.read`; provider/sender writes use `communication.providers.manage`; template/approval writes use `communication.templates.manage`; price writes use `plans.manage`; credit adjustment uses `communication.credits.adjust`.
- Platform-wide overview, requests, production usage, delivery metadata/details/attempts/provider events, purchase inspection, selected outbox inspection, institute provider metadata, credit balance/ledger, and a reconciliation snapshot are available.
- Managed provider, sender identity, system template and managed approval APIs are reusable. Resend is in the managed provider registry. Provider validation is structural or simulated; no Resend health/test-send route exists. Real external delivery remains guarded off.
- Platform announcement authoring/audience APIs, platform delivery retry/reconcile actions, global policy controls, platform admin inbox, alert resolution and general audit history are absent. Institute CRM and Student Portal routes remain separate boundaries.

## API documentation

`docs/api/platform-communication-admin.md` now documents registered platform routes, auth/permissions, filters, pagination, statuses, request constraints, response behavior, access boundaries, known operational limits, the capability matrix and frontend handoff scope. It links to the existing detailed provider, sender, template, pricing and accounting documents rather than creating duplicate resource references.

## Recommended UI

Communication navigation should include Overview, Delivery Logs, System Templates and Providers. Keep delivery logs inspection-only. Defer Announcements, global Settings, test-send/health controls, and platform administrator notifications until backend contracts exist. Price and feature entitlement management stays in existing plan administration.

## Verification and limits

- Confirmed route mounts in `src/app.ts` and matched the platform route implementations, schemas and existing API references.
- Confirmed the platform frontend repository is not available in the workspace; this task therefore updates the backend API handoff only.
- No tests or runtime checks were run because the changes are documentation-only. No endpoint, migration, dependency or frontend change was made.

## Next task

Use the handoff to scope Platform Administration frontend work for the four supported sections. Keep platform announcements and any operational actions blocked on approved backend contracts.
