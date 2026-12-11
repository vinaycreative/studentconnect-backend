import { AppError } from '../../../middleware/error.middleware.js';
import type { InstituteContext } from '../../../shared/express.d.js';
import { assertInstituteActive, fetchBranchStatus } from '../academic.helper.js';
import * as repo from './batches.repository.js';
import type {
  CreateBatchInput,
  ListBatchesQuery,
  UpdateBatchInput,
} from './batches.schema.js';
import type { AcademicBatch, PaginatedAcademicBatches } from './batches.types.js';

export const createBatchesService = () => {
  const listBatches = async (
    accessToken: string,
    context: InstituteContext,
    query: ListBatchesQuery,
  ): Promise<PaginatedAcademicBatches> => {
    if (query.branch_id) {
      const branch = await fetchBranchStatus(accessToken, context.instituteId, query.branch_id);
      if (!branch) {
        if (context.isOwner || context.branchAccessType === 'all') {
          throw new AppError(404, 'BRANCH_NOT_FOUND', 'Branch not found in this institute');
        }
        throw new AppError(403, 'BRANCH_ACCESS_DENIED', 'You do not have access to this branch');
      }
    }

    const { batches, total } = await repo.listBatches(accessToken, context.instituteId, query);
    return {
      batches,
      pagination: {
        total,
        limit: query.limit,
        offset: query.offset,
      },
    };
  };

  const getBatch = async (
    accessToken: string,
    context: InstituteContext,
    batchId: string,
  ): Promise<AcademicBatch> => {
    const batch = await repo.findBatchById(accessToken, context.instituteId, batchId);
    if (!batch) {
      throw new AppError(404, 'BATCH_NOT_FOUND', 'Batch not found in this institute');
    }
    return batch;
  };

  const createBatch = async (
    accessToken: string,
    context: InstituteContext,
    input: CreateBatchInput,
  ): Promise<AcademicBatch> => {
    assertInstituteActive(context, 'Institute must be active before creating batches');
    return repo.createBatchRpc(accessToken, context.instituteId, input);
  };

  const updateBatch = async (
    accessToken: string,
    context: InstituteContext,
    batchId: string,
    input: UpdateBatchInput,
  ): Promise<AcademicBatch> => {
    assertInstituteActive(context, 'Institute must be active to update batches');
    return repo.updateBatchRpc(accessToken, context.instituteId, batchId, input);
  };

  const activateBatch = async (
    accessToken: string,
    context: InstituteContext,
    batchId: string,
  ): Promise<AcademicBatch> => {
    assertInstituteActive(context, 'Institute must be active to activate batches');
    return repo.activateBatchRpc(accessToken, context.instituteId, batchId);
  };

  const completeBatch = async (
    accessToken: string,
    context: InstituteContext,
    batchId: string,
  ): Promise<AcademicBatch> => {
    assertInstituteActive(context, 'Institute must be active to complete batches');
    return repo.completeBatchRpc(accessToken, context.instituteId, batchId);
  };

  const cancelBatch = async (
    accessToken: string,
    context: InstituteContext,
    batchId: string,
  ): Promise<AcademicBatch> => {
    assertInstituteActive(context, 'Institute must be active to cancel batches');
    return repo.cancelBatchRpc(accessToken, context.instituteId, batchId);
  };

  const archiveBatch = async (
    accessToken: string,
    context: InstituteContext,
    batchId: string,
  ): Promise<AcademicBatch> => {
    assertInstituteActive(context, 'Institute must be active to archive batches');
    return repo.archiveBatchRpc(accessToken, context.instituteId, batchId);
  };

  return {
    listBatches,
    getBatch,
    createBatch,
    updateBatch,
    activateBatch,
    completeBatch,
    cancelBatch,
    archiveBatch,
  };
};

export type BatchesService = ReturnType<typeof createBatchesService>;
export const batchesService = createBatchesService();
