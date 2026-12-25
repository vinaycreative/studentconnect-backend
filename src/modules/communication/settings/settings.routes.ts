import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { userDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import { requireInstituteAuthorization } from '../../../middleware/institute-authorization.middleware.js';
import { requireStudentInstituteContext } from '../../../middleware/student-institute-context.middleware.js';
import { consentFilter, decision, manageConsent, staffDecision } from './consent.service.js';
import { eventPatch, preferencesPatch, reminderPut, settingsPatch } from './policy.js';
import { databaseError, manageSettings, selfPreferences } from './settings.service.js';

export const studentPreferencesRouter = Router();
const studentPath = '/institutes/:instituteId/communication-preferences';
const studentPreferences: RequestHandler = async (req, res) => {
  const { studentId, instituteId } = req.studentInstituteContext!;
  const patch = req.method === 'PATCH' ? preferencesPatch.parse(req.body) : undefined;
  const data = await selfPreferences({ instituteId, id: studentId, kind: 'student' }, req.studentAuth!.authId, patch);
  res.json({ data });
};
studentPreferencesRouter.route(studentPath).all(requireStudentInstituteContext).get(studentPreferences).patch(studentPreferences);

export const communicationRouter = Router({ mergeParams: true });
const settingsAuth = requireInstituteAuthorization({ permissions: ['communication.settings.manage'] });
for (const section of ['settings', 'events', 'reminders'] as const) {
  const handle: RequestHandler = async (req, res) => {
    const { instituteId, memberId } = req.instituteContext!;
    const schema = section === 'events' ? eventPatch : section === 'reminders' ? reminderPut : settingsPatch;
    const patch = req.method === 'GET' ? undefined : schema.parse(req.body);
    const data = await manageSettings(userDb(req.instituteAuth!.accessToken), instituteId, memberId, patch, section === 'reminders');
    const { version, timezone, updated_at, updated_by_member_id } = data;
    res.json({ data: section === 'settings' ? data : { version, timezone, updated_at, updated_by_member_id, [section]: data[section] } });
  };
  const route = communicationRouter.route('/communication/' + section).all(...settingsAuth).get(handle);
  if (section === 'reminders') route.put(handle);
  else route.patch(handle);
}

const memberPatch = z.union([preferencesPatch, z.strictObject({ consent: decision })]);
const memberPreferences: RequestHandler = async (req, res) => {
  const { instituteId, memberId } = req.instituteContext!;
  const subject = { instituteId, id: memberId, kind: 'member' } as const;
  const patch = req.method === 'PATCH' ? memberPatch.parse(req.body) : undefined;
  if (patch && 'consent' in patch) {
    res.json({ data: await manageConsent(subject, memberId, patch.consent, patch.consent) });
  } else if (!patch && Object.keys(req.query).length) {
    res.json({ data: await manageConsent(subject, memberId, consentFilter.parse(req.query)) });
  } else {
    res.json({ data: await selfPreferences(subject, req.instituteAuth!.authId, patch) });
  }
};
communicationRouter.route('/members/me/communication-preferences')
  .all(...requireInstituteAuthorization({ requireSubscription: false })).get(memberPreferences).patch(memberPreferences);

const consent: RequestHandler = async (req, res) => {
  const { instituteId, memberId } = req.instituteContext!;
  const studentId = z.uuid().parse(req.params.studentId);
  const { data, error } = await userDb(req.instituteAuth!.accessToken).rpc('can_manage_communication_consent', {
    p_institute_id: instituteId, p_student_id: studentId,
  });
  if (error) throw databaseError();
  if (!data) throw new AppError(404, 'NOT_FOUND', 'Student unavailable');
  const change = req.method === 'PATCH' ? staffDecision.parse(req.body) : undefined;
  const filter = change ?? consentFilter.parse(req.query);
  res.set('Cache-Control', 'no-store');
  res.json({ data: await manageConsent({ instituteId, id: studentId, kind: 'student' }, memberId, filter, change) });
};
communicationRouter.route('/students/:studentId/communication-consent')
  .all(...requireInstituteAuthorization({ permissions: ['communication.consent.manage'] })).get(consent).patch(consent);
