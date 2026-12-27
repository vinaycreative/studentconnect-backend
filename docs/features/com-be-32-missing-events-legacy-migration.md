# COM-BE-32 — Missing Business Events & Legacy Notification Integration

## Summary

Migrates the 4 remaining legacy direct-insert notification triggers (`trg_sp_be19_*`) into the centralized transactional outbox and effective policy engine, completes the `academic.holiday_changed` lifecycle (including deletion and branch-scope changes), and documents the verified reason `auth.member_invitation_issued` intentionally retains no producer.

No new tables, HTTP endpoints, workers, or dependencies were introduced.

## Migrated Legacy Notification Triggers

| Legacy trigger (dropped) | Outbox event (`v1`) | Handler / consumer | Event key preserved | Action data |
|---|---|---|---|---|
| `trg_sp_be19_fee_agreement_notification` | `fees.agreement_available` (new) | `service_handle_fee_communication_event` | `fee_agreement:<id>` | `{ resource_type: 'fee_agreement', resource_id, action: 'view' }` |
| `trg_sp_be19_installment_notification` | `fees.installment_due_date_changed` (new) | `service_handle_fee_communication_event` | `installment_due:<id>:<due_date>` | `{ resource_type: 'fee_agreement', resource_id, action: 'view' }` |
| `trg_sp_be19_ranking_notification` | `ranking.published` (reused) | `service_handle_academic_communication_event` | `ranking_published:<ranking_id>:<student_id>` | `{ resource_type: 'academic_exam', resource_id: exam_id, action: 'view' }` |
| `trg_sp_be19_reward_notification` | `reward.status_changed` (reused) | `service_handle_academic_communication_event` | `reward_status:<award_id>:<status>` | `{ resource_type: 'academic_exam_reward', resource_id: reward_id, action: 'view' }` |

All 4 events are default-enabled for `in_app` only in `DEFAULT_EVENT_POLICIES` and `private.default_in_app_event_policy()`, and enforce explicit institute preferences and personal student opt-outs.

### Fee Agreements & Installment Due-Date Changes
- `fees.agreement_available`: emitted on `INSERT INTO public.student_fee_agreements` only (internal updates never notify). Note: `student.admission_confirmed` covers enrollment/batch confirmation; `fees.agreement_available` covers the financial agreement separately with no duplicate fee agreement notices.
- `fees.installment_due_date_changed`: emitted on `UPDATE OF due_date` only when `old.due_date IS DISTINCT FROM new.due_date` and `new.superseded_at IS NULL`. Includes the updated due date in the message (`Your fee installment due date has been updated to <due_date>.`). Obsolete queued reminders continue to be invalidated by COM-BE-30's `INSTALLMENT_RESCHEDULED` revalidation.

### Rankings & Rewards
- `ranking.published`: emitted on `INSERT INTO public.academic_exam_ranking_entries`, deduplicated by `idempotency_key = 'ranking.published:' || new.ranking_id::text` (one outbox event per finalized ranking rather than one per student row). Consumer verifies `r.status = 'finalized'`, `x.purpose <> 'practice'`, `x.results_published_at IS NOT NULL`, `x.status = 'completed'`, active linked student, and `exam` preferences. Never exposes other students' ranks or scores.
- `reward.status_changed`: emitted on `UPDATE OF status ON public.academic_exam_reward_awards` only when `new.status IN ('confirmed', 'distributed')` and `old.status IS DISTINCT FROM new.status` (`revision`: `1` = confirmed, `2` = distributed). Consumer verifies `rw.status = 'published'`, non-practice exam with published results, active linked student, and `exam` preferences. Draft/unpublished rewards never notify.

## Holiday Lifecycle Completeness

Extended `trg_com_be21_holiday_outbox` (`AFTER INSERT OR UPDATE OR DELETE ON public.academic_holidays`) and `academic.holiday_changed` (`payload.reason_code`):
- `HOLIDAY_DECLARED` (`INSERT`): notifies affected students + relevant faculty; resolves guardian intent.
- `HOLIDAY_UPDATED` (`UPDATE` of `branch_id`, `name`, `start_date`, or `end_date`): skips insignificant metadata updates; notifies affected recipients for the updated holiday.
- `HOLIDAY_SCOPE_REMOVED` (companion event on `UPDATE` when `old.branch_id IS DISTINCT FROM new.branch_id` and `new.branch_id IS NOT NULL`): preserves prior branch scope in the immutable `idempotency_key` (`academic.holiday_scope_removed:<id>:<old_branch|all>:<new_branch>:<micros>`) and notifies previously affected students/faculty no longer covered by the new branch.
- `HOLIDAY_DELETED` (`DELETE`): preserves deleted branch scope in `idempotency_key` (`academic.holiday_deleted:<id>:<old_branch|all>:<micros>`) so the worker resolves affected students/faculty without reading the deleted row.

## Intentionally Retained Direct / Unproduced Paths

- **`auth.member_invitation_issued` producer:** Intentionally NOT added to `create_institute_member_invitation` / `resend_institute_member_invitation`. Verified SQL enforces `v_member.auth_id IS NOT NULL` → `MEMBER_ALREADY_LINKED`, meaning every invited member is unlinked and cannot authenticate to read in-app notifications prior to accepting. Invitation emails continue delivering independently of institute communication settings and credits. The existing `service_handle_member_invitation_notification` consumer remains intact for compatibility.
- **Authentication emails & platform-critical operations:** Remain independent of institute communication settings and credits.

## Baseline System Templates

Idempotently seeded `in_app` baseline templates (`on conflict do nothing`) for `fees.agreement_available`, `fees.installment_due_date_changed`, `ranking.published`, and `reward.status_changed`. Broader template rendering refactoring remains in COM-BE-33.

## Safety & Compatibility

- Legacy triggers dropped only after equivalent outbox producers and consumers were installed in the same migration (zero duplicate old+new emission window).
- Historical notifications and event keys preserved. No historical events replayed or backfilled.
- External channels remain disabled by default; `onlySimulated`, `EXTERNAL_POLICY_PENDING`, consent, and credit safeguards remain unchanged.

## Migration

- `supabase/migrations/20261228020000_com_be_32_missing_events_legacy_migration.sql`
