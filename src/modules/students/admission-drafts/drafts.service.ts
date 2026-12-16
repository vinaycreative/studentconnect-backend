import { AppError } from '../../../middleware/error.middleware.js';
import type { InstituteContext } from '../../../shared/express.d.js';
import { assertInstituteActive } from '../../academic/academic.helper.js';
import { createAdmissionSchema } from '../admissions/admissions.schema.js';
import * as repo from './drafts.repository.js';
import type {
  CompleteDraftInput,
  CreateDraftInput,
  DiscardDraftInput,
  ListDraftsQuery,
  UpdateDraftInput,
} from './drafts.schema.js';

export const createAdmissionDraftsService = () => ({
  create: async (token: string, context: InstituteContext, input: CreateDraftInput) => {
    assertInstituteActive(context, 'Institute must be active to save admission drafts');
    return repo.createDraft(token, context.instituteId, input);
  },

  list: (token: string, context: InstituteContext, query: ListDraftsQuery) =>
    repo.listDrafts(token, context.instituteId, query),

  get: async (token: string, context: InstituteContext, draftId: string) => {
    const draft = await repo.getDraft(token, context.instituteId, draftId);
    if (!draft) throw new AppError(404, 'DRAFT_NOT_FOUND', 'Admission draft not found in this institute');
    return draft;
  },

  update: async (
    token: string,
    context: InstituteContext,
    draftId: string,
    input: UpdateDraftInput,
  ) => {
    assertInstituteActive(context, 'Institute must be active to update admission drafts');
    return repo.updateDraft(token, context.instituteId, draftId, input);
  },

  discard: async (
    token: string,
    context: InstituteContext,
    draftId: string,
    input: DiscardDraftInput,
  ) => {
    assertInstituteActive(context, 'Institute must be active to discard admission drafts');
    return repo.discardDraft(token, context.instituteId, draftId, input);
  },

  complete: async (
    token: string,
    context: InstituteContext,
    draftId: string,
    input: CompleteDraftInput,
  ) => {
    assertInstituteActive(context, 'Institute must be active to complete admission drafts');
    const draft = await repo.getDraftRow(token, context.instituteId, draftId);
    if (!draft) throw new AppError(404, 'DRAFT_NOT_FOUND', 'Admission draft not found in this institute');

    if (draft.status === 'completed') {
      if (draft.completion_idempotency_key === input.idempotency_key) {
        return repo.completeDraft(token, context.instituteId, draftId, input);
      }
      throw new AppError(
        409,
        'DRAFT_ALREADY_COMPLETED',
        'Completed admission drafts cannot be modified or completed again',
      );
    }

    if (draft.status === 'discarded') {
      throw new AppError(
        409,
        'DRAFT_ALREADY_DISCARDED',
        'Discarded admission drafts cannot be modified or completed',
      );
    }

    if (input.expected_revision !== undefined && draft.revision !== input.expected_revision) {
      throw new AppError(
        409,
        'DRAFT_REVISION_CONFLICT',
        'The admission draft has been modified by another request; reload the latest revision',
      );
    }

    const fee = (draft.fee_payload ?? {}) as Record<string, unknown>;
    const studentPayload =
      draft.student_payload && Object.keys(draft.student_payload).length > 0
        ? draft.student_payload
        : undefined;

    createAdmissionSchema.parse({
      course_id: draft.course_id,
      branch_id: draft.branch_id,
      session_id: draft.session_id,
      enquiry_id: draft.enquiry_id,
      student_id: draft.student_id,
      student: studentPayload,
      admission_date: draft.admission_date ?? undefined,
      start_date: draft.start_date,
      expected_end_date: draft.expected_end_date,
      notes: draft.notes,
      idempotency_key: input.idempotency_key,
      discount_type: fee.discount_type ?? null,
      discount_value: fee.discount_value ?? 0,
      scholarship_amount: fee.scholarship_amount ?? 0,
      additional_charges: fee.additional_charges ?? [],
      installments: fee.installments ?? undefined,
      batch_id: draft.batch_id,
      roll_number: draft.roll_number,
    });

    return repo.completeDraft(token, context.instituteId, draftId, input);
  },
});

export type AdmissionDraftsService = ReturnType<typeof createAdmissionDraftsService>;
export const admissionDraftsService = createAdmissionDraftsService();
