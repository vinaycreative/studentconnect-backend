import { AppError } from '../../../middleware/error.middleware.js';
import type { InstituteContext } from '../../../shared/express.d.js';
import { assertInstituteActive } from '../academic.helper.js';
import * as repo from './timetables.repository.js';
import type {
  CreateLectureInput, CreateTimetableInput, ListLecturesQuery, ListTimetablesQuery,
  RescheduleLectureInput, SubstituteProfessorInput, UpdateTimetableInput,
} from './timetables.schema.js';

export const createTimetablesService = () => {
  const getTimetable = async (token: string, context: InstituteContext, id: string) => {
    const item = await repo.getTimetable(token, context.instituteId, id);
    if (!item) throw new AppError(404, 'TIMETABLE_NOT_FOUND', 'Timetable not found in this institute');
    return item;
  };
  const getLecture = async (token: string, context: InstituteContext, id: string) => {
    const item = await repo.getLecture(token, context.instituteId, id);
    if (!item) throw new AppError(404, 'LECTURE_NOT_FOUND', 'Lecture not found in this institute');
    return item;
  };
  return {
    listTimetables: (token: string, context: InstituteContext, query: ListTimetablesQuery) => repo.listTimetables(token, context.instituteId, query),
    getTimetable,
    createTimetable: (token: string, context: InstituteContext, input: CreateTimetableInput) => {
      assertInstituteActive(context, 'Institute must be active before creating timetables');
      return repo.createTimetable(token, context.instituteId, input);
    },
    updateTimetable: (token: string, context: InstituteContext, id: string, input: UpdateTimetableInput) => {
      assertInstituteActive(context, 'Institute must be active to update timetables');
      return repo.updateTimetable(token, context.instituteId, id, input);
    },
    transitionTimetable: (token: string, context: InstituteContext, id: string, action: 'deactivate'|'reactivate'|'archive') => {
      assertInstituteActive(context, 'Institute must be active to change timetable status');
      return repo.transitionTimetable(token, context.instituteId, id, action);
    },
    generateLectures: (token: string, context: InstituteContext, id: string) => {
      assertInstituteActive(context, 'Institute must be active to generate lectures');
      return repo.generateLectures(token, context.instituteId, id);
    },
    listLectures: (token: string, context: InstituteContext, query: ListLecturesQuery) => repo.listLectures(token, context.instituteId, query),
    getLecture,
    createLecture: (token: string, context: InstituteContext, input: CreateLectureInput) => {
      assertInstituteActive(context, 'Institute must be active before creating lectures');
      return repo.createLecture(token, context.instituteId, input);
    },
    rescheduleLecture: (token: string, context: InstituteContext, id: string, input: RescheduleLectureInput) => {
      assertInstituteActive(context, 'Institute must be active to reschedule lectures');
      return repo.rescheduleLecture(token, context.instituteId, id, input);
    },
    substituteProfessor: (token: string, context: InstituteContext, id: string, input: SubstituteProfessorInput) => {
      assertInstituteActive(context, 'Institute must be active to substitute professors');
      return repo.substituteProfessor(token, context.instituteId, id, input);
    },
    transitionLecture: (token: string, context: InstituteContext, id: string, action: 'cancel'|'start'|'complete', payload: object) => {
      assertInstituteActive(context, 'Institute must be active to change lecture status');
      return repo.transitionLecture(token, context.instituteId, id, action, payload);
    },
  };
};

export type TimetablesService = ReturnType<typeof createTimetablesService>;
export const timetablesService = createTimetablesService();
