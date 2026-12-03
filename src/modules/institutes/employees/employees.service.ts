import { AppError } from '../../../middleware/error.middleware.js';
import type { InstituteContext } from '../../../shared/express.d.js';
import { assertBranchVisibleToActor } from '../staff-member.helper.js';
import * as repo from './employees.repository.js';
import type {
  CreateEmployeeInput,
  ListEmployeesQuery,
  TerminateEmployeeInput,
  UpdateEmployeeInput,
} from './employees.schema.js';
import type { InstituteEmployeeDetail, PaginatedEmployees } from './employees.types.js';

const assertInstituteActive = (context: InstituteContext, message: string): void => {
  if (context.instituteStatus !== 'active') {
    throw new AppError(409, 'INSTITUTE_NOT_ACTIVE', message);
  }
};

export const createEmployeesService = () => {
  const listEmployees = async (
    accessToken: string,
    context: InstituteContext,
    query: ListEmployeesQuery,
  ): Promise<PaginatedEmployees> => {
    if (query.branch_id && !context.isOwner && context.branchAccessType !== 'all') {
      const visible = await assertBranchVisibleToActor(
        accessToken,
        context.instituteId,
        query.branch_id,
      );
      if (!visible) {
        throw new AppError(403, 'BRANCH_ACCESS_DENIED', 'You do not have access to this branch');
      }
    }

    const { employees, total } = await repo.listEmployees(accessToken, context.instituteId, query);
    return {
      employees,
      pagination: {
        total,
        limit: query.limit,
        offset: query.offset,
      },
    };
  };

  const getEmployee = async (
    accessToken: string,
    context: InstituteContext,
    employeeId: string,
  ): Promise<InstituteEmployeeDetail> => {
    const employee = await repo.findEmployeeById(accessToken, context.instituteId, employeeId);
    if (!employee) {
      throw new AppError(404, 'EMPLOYEE_NOT_FOUND', 'Institute employee not found');
    }
    return employee;
  };

  const createEmployee = async (
    accessToken: string,
    context: InstituteContext,
    input: CreateEmployeeInput,
  ): Promise<InstituteEmployeeDetail> => {
    assertInstituteActive(context, 'Institute must be active before creating employees');
    return repo.createEmployeeRpc(accessToken, context.instituteId, input);
  };

  const updateEmployee = async (
    accessToken: string,
    context: InstituteContext,
    employeeId: string,
    input: UpdateEmployeeInput,
  ): Promise<InstituteEmployeeDetail> => {
    assertInstituteActive(context, 'Institute must be active to update employees');
    return repo.updateEmployeeRpc(accessToken, context.instituteId, employeeId, input);
  };

  const deactivateEmployee = async (
    accessToken: string,
    context: InstituteContext,
    employeeId: string,
  ): Promise<InstituteEmployeeDetail> => {
    assertInstituteActive(context, 'Institute must be active to deactivate employees');
    return repo.deactivateEmployeeRpc(accessToken, context.instituteId, employeeId);
  };

  const reactivateEmployee = async (
    accessToken: string,
    context: InstituteContext,
    employeeId: string,
  ): Promise<InstituteEmployeeDetail> => {
    assertInstituteActive(context, 'Institute must be active to reactivate employees');
    return repo.reactivateEmployeeRpc(accessToken, context.instituteId, employeeId);
  };

  const terminateEmployee = async (
    accessToken: string,
    context: InstituteContext,
    employeeId: string,
    input: TerminateEmployeeInput,
  ): Promise<InstituteEmployeeDetail> => {
    assertInstituteActive(context, 'Institute must be active to terminate employees');
    return repo.terminateEmployeeRpc(
      accessToken,
      context.instituteId,
      employeeId,
      input.leaving_date,
    );
  };

  const archiveEmployee = async (
    accessToken: string,
    context: InstituteContext,
    employeeId: string,
  ): Promise<InstituteEmployeeDetail> => {
    assertInstituteActive(context, 'Institute must be active to archive employees');
    return repo.archiveEmployeeRpc(accessToken, context.instituteId, employeeId);
  };

  return {
    listEmployees,
    getEmployee,
    createEmployee,
    updateEmployee,
    deactivateEmployee,
    reactivateEmployee,
    terminateEmployee,
    archiveEmployee,
  };
};

export type EmployeesService = ReturnType<typeof createEmployeesService>;
export const employeesService = createEmployeesService();

