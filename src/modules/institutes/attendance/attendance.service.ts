import type { InstituteContext } from '../../../shared/express.d.js';
import * as repo from './attendance.repository.js';
import type {
  CheckInInput,
  CheckOutInput,
  CorrectVisitInput,
  FeeDecisionInput,
  ListOnPremisesQuery,
  ListVisitsQuery,
  ManualVisitInput,
  StudentVisitsQuery,
} from './attendance.schema.js';

export const createInstituteAttendanceService = () => ({
  checkIn: (token: string, context: InstituteContext, input: CheckInInput) => repo.checkIn(token, context.instituteId, input),
  checkOut: (token: string, context: InstituteContext, input: CheckOutInput) => repo.checkOut(token, context.instituteId, input),
  manual: (token: string, context: InstituteContext, input: ManualVisitInput) => repo.createManualVisit(token, context.instituteId, input),
  feeDecision: (token: string, context: InstituteContext, input: FeeDecisionInput) => repo.recordFeeDecision(token, context.instituteId, input),
  correct: (token: string, context: InstituteContext, visitId: string, input: CorrectVisitInput) => repo.correctVisit(token, context.instituteId, visitId, input),
  listDaily: (token: string, context: InstituteContext, filters: ListVisitsQuery) => repo.listDailyVisits(token, context.instituteId, filters),
  listOnPremises: (token: string, context: InstituteContext, filters: ListOnPremisesQuery) => repo.listOnPremises(token, context.instituteId, filters),
  listStudent: (token: string, context: InstituteContext, studentId: string, filters: StudentVisitsQuery) => repo.listStudentVisits(token, context.instituteId, studentId, filters),
  listEvents: (token: string, context: InstituteContext, visitId: string) => repo.listVisitEvents(token, context.instituteId, visitId),
});

export type InstituteAttendanceService = ReturnType<typeof createInstituteAttendanceService>;
export const instituteAttendanceService = createInstituteAttendanceService();
