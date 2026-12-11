import type { InstituteContext } from '../../../shared/express.d.js';
import * as repo from './batch-allocations.repository.js';
import type { BatchStudentsQuery } from './batch-allocations.schema.js';
export const batchAllocationsService = { list: (token: string, context: InstituteContext, batchId: string, q: BatchStudentsQuery) => repo.listBatchStudents(token, context.instituteId, batchId, q) };
