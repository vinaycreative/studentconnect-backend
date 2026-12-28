# COM-BE-35 — Contextual Communication API Integration

## Implemented slice

The existing `POST /v1/institutes/:instituteId/communication/preview` and `POST .../communication/requests` routes accept an optional typed `source_reference`. The backend resolves the reference inside the active institute, checks the appropriate domain read permission, derives the standard audience when no target is supplied, or rejects target expansion beyond the contextual audience. Existing preview, audience eligibility, channel/category settings, template resolution, idempotency, request snapshot and scheduler paths are reused.

Supported references: enquiry, student, fee installment, batch, finalized absence, lecture, holiday, published assignment, scheduled examination, and published result. Authoritative data is resolved from current records, including signed fee allocations for outstanding installment balance. Context variables cannot be overridden by client template variables. Request history exposes the source reference without exposing the rest of `audience_criteria`.

Scheduled requests persist the reference in the existing `audience_criteria` JSON and resolve it again before queueing. No database migration, table, worker, dependency, or frontend change was required.

## API behavior

- Context sets the required business category; mismatches return `CONTEXT_CATEGORY_MISMATCH`.
- Contextual preview and submission require the existing communication permission plus the corresponding domain read permission, unless the actor is the institute owner.
- Existing branch access and audience eligibility checks still run on derived targets.
- Contextual requests default recipient category to `enquiry` for enquiry context and `student` for other resources. Guardian inclusion must be explicitly selected.
- Template mode may omit both template identifiers when the context has a mapped system template. The existing institute/system template resolver and approval gates remain authoritative.
- Preview writes no communication request, outbox event, notification, delivery, reservation or ledger row.
- External delivery remains disabled. Enquiry contact delivery remains blocked by existing consent restrictions.

## Known limitations

- Only one source reference is accepted per request. Multiple fee installments cannot yet receive separate per-installment amount/date variables in one bulk request.
- Existing contextual requests require the caller’s chosen channels and business category. Automatic audience derivation does not widen recipient categories beyond the default student/enquiry audience.
- No dedicated tests yet cover every resource-specific database lookup, authorization failure, stale scheduled context, or fee allocation correction. The existing local integration fixture depends on stale onboarding setup behavior; no database reset was performed.
- Automatic/manual communication duplicate-history comparison is not available in the current request history contract.

See [communication request API](../api/communication-requests.md) for the request shape and limitations.
