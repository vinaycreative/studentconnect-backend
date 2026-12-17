import { AppError } from '../../../middleware/error.middleware.js';
import type { InstituteContext } from '../../../shared/express.d.js';
import { assertAllBranchAccess, assertInstituteActive } from '../academic.helper.js';
import * as repo from './holidays.repository.js';
import type { CreateHolidayInput, ListHolidaysQuery, UpdateHolidayInput } from './holidays.schema.js';

export const createHolidaysService = () => {
  const assertBranchActive = async (token: string, instituteId: string, branchId: string) => {
    const status = await repo.getBranchStatus(token, instituteId, branchId);
    if (status && status !== 'active') {
      throw new AppError(409, 'BRANCH_NOT_ACTIVE', 'Only active branches can be assigned academic holidays');
    }
  };
  const getHoliday = async (token: string, context: InstituteContext, id: string) => {
    const row = await repo.getHoliday(token, context.instituteId, id);
    if (!row) throw new AppError(404, 'HOLIDAY_NOT_FOUND', 'Holiday not found in this institute');
    return row;
  };
  return {
    listHolidays: (token: string, context: InstituteContext, query: ListHolidaysQuery) =>
      repo.listHolidays(token, context.instituteId, query),
    getHoliday,
    createHoliday: (token: string, context: InstituteContext, input: CreateHolidayInput) => {
      assertInstituteActive(context, 'Institute must be active before creating holidays');
      if (input.branch_id == null) assertAllBranchAccess(context, 'Institute-wide holidays require institute-level access');
      if (input.branch_id) return assertBranchActive(token, context.instituteId, input.branch_id)
        .then(() => repo.createHoliday(token, context.instituteId, input));
      return repo.createHoliday(token, context.instituteId, input);
    },
    updateHoliday: async (token: string, context: InstituteContext, id: string, input: UpdateHolidayInput) => {
      assertInstituteActive(context, 'Institute must be active to update holidays');
      if (input.branch_id === null) assertAllBranchAccess(context, 'Institute-wide holidays require institute-level access');
      const current = await getHoliday(token, context, id);
      if (input.branch_id === undefined && current.branch_id === null) assertAllBranchAccess(context, 'Institute-wide holidays require institute-level access');
      if (input.branch_id && input.branch_id !== current.branch_id) {
        await assertBranchActive(token, context.instituteId, input.branch_id);
      }
      return repo.updateHoliday(token, context.instituteId, id, input);
    },
    deleteHoliday: async (token: string, context: InstituteContext, id: string) => {
      assertInstituteActive(context, 'Institute must be active to delete holidays');
      const current = await getHoliday(token, context, id);
      if (current.branch_id === null) assertAllBranchAccess(context, 'Institute-wide holidays require institute-level access');
      return repo.deleteHoliday(token, context.instituteId, id);
    },
  };
};

export type HolidaysService = ReturnType<typeof createHolidaysService>;
export const holidaysService = createHolidaysService();
