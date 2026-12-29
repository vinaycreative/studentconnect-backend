import { Router } from 'express';
import { z } from 'zod';
import { adminDb, userDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import { requireStudentAuth } from '../../../middleware/student-auth.middleware.js';
import { resolveStudentInstituteContext } from '../../../middleware/student-institute-context.middleware.js';
import { subscriptionsService } from '../../platform/subscriptions/index.js';

const uuid = z.uuid();
const listSchema = z.object({
  institute_id: uuid.optional(), category: z.string().trim().min(1).max(80).optional(),
  read_status: z.enum(['all', 'read', 'unread']).default('all'),
  unread_only: z.enum(['true', 'false']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30), offset: z.coerce.number().int().min(0).default(0),
}).strict().refine((value) => !(value.unread_only === 'true' && value.read_status === 'read'), {
  message: 'unread_only cannot be combined with read_status=read', path: ['read_status'],
});
const idsSchema = z.object({ notification_ids: z.array(uuid).min(1).max(100), institute_id: uuid.optional() }).strict();
const readAllQuerySchema = z.object({ institute_id: uuid.optional() }).strict();

const academicTypes = [
  'exam_scheduled', 'online_exam_published', 'practice_test_available', 'results_published', 'student_achievement_verified',
  'lecture_cancelled', 'lecture_rescheduled', 'academic_material_published', 'assignment_published', 'assignment_deadline_changed', 'assignment_evaluated',
  'exam_schedule_changed', 'exam_cancelled', 'ranking_published', 'reward_updated',
];
const financialTypes = ['fee_agreement_available', 'installment_due_date_changed', 'payment_confirmed', 'receipt_available', 'fee_adjustment_applied', 'fee_refund_processed'];
const canonicalFeeReminderCategory = 'installment_reminder_due';
const feeReminderNotificationTypes = ['fee_installment_reminder', canonicalFeeReminderCategory] as const;
type NotificationScope = { instituteId: string; studentId: string; academicEnabled: boolean; feesEnabled: boolean };
type NotificationRow = { id: string; institute_id: string; student_id: string | null; notification_type: string; title: string; message: string; action_data: Record<string, unknown>; read_at: string | null; created_at: string; expires_at: string | null };

export const normalizeStudentNotificationCategory = (notificationType: string): string =>
  feeReminderNotificationTypes.includes(notificationType as (typeof feeReminderNotificationTypes)[number])
    ? canonicalFeeReminderCategory
    : notificationType;

export const resolveStudentNotificationTypeFilter = (category: string): readonly string[] =>
  feeReminderNotificationTypes.includes(category as (typeof feeReminderNotificationTypes)[number])
    ? feeReminderNotificationTypes
    : [category];

const notificationEntitlement = (type: string): 'academic' | 'fees' | null => {
  if (academicTypes.includes(type) || /^(academic|exam|practice|assignment|lecture|material|ranking|reward|student_achievement)_/.test(type)) return 'academic';
  if (financialTypes.includes(type) || /^(fee|installment|payment|receipt|refund)_/.test(type)) return 'fees';
  return null;
};
const canReadType = (scope: NotificationScope, type: string) => {
  const entitlement = notificationEntitlement(type);
  return entitlement === null || (entitlement === 'academic' ? scope.academicEnabled : scope.feesEnabled);
};

export const createStudentNotificationsRouter = () => {
  const router = Router();
  router.use(requireStudentAuth);

  const resolveScopes = async (authId: string, selectedInstituteId?: string): Promise<NotificationScope[]> => {
    const db = adminDb();
    const { data: profiles, error } = selectedInstituteId
      ? await db.from('students').select('id,institute_id').eq('auth_id', authId).eq('institute_id', selectedInstituteId)
      : await db.from('students').select('id,institute_id').eq('auth_id', authId);
    if (error) throw new AppError(500, 'NOTIFICATIONS_CONTEXT_FAILED', 'Unable to load notification context');
    if (selectedInstituteId && !profiles?.length) throw new AppError(404, 'STUDENT_MEMBERSHIP_NOT_FOUND', 'Student membership was not found');
    const results = await Promise.all((profiles ?? []).map(async (profile) => {
      try {
        const context = await resolveStudentInstituteContext(authId, profile.institute_id);
        const snapshot = await subscriptionsService.resolveEffectiveForInstitute(profile.institute_id);
        return { instituteId: profile.institute_id, studentId: context.studentId,
          academicEnabled: Boolean(snapshot?.entitlements.some((item) => item.feature_key === 'academic.enabled' && item.is_enabled)),
          feesEnabled: Boolean(snapshot?.entitlements.some((item) => item.feature_key === 'fees.enabled' && item.is_enabled)) } satisfies NotificationScope;
      } catch (error) {
        if (selectedInstituteId) throw error;
        return null;
      }
    }));
    return results.filter((row): row is NotificationScope => row !== null);
  };

  const applyCommonFilters = (query: ReturnType<ReturnType<typeof userDb>['from']>, scope: NotificationScope, filters: { category?: string; read_status?: 'all' | 'read' | 'unread'; unread_only?: 'true' | 'false' }) => {
    let result = query.eq('institute_id', scope.instituteId).eq('student_id', scope.studentId)
      .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`);
    if (filters.category) {
      const notificationTypes = resolveStudentNotificationTypeFilter(filters.category);
      result = notificationTypes.length === 1
        ? result.eq('notification_type', notificationTypes[0])
        : result.in('notification_type', notificationTypes);
    }
    if (filters.read_status === 'read') result = result.not('read_at', 'is', null);
    if (filters.read_status === 'unread' || filters.unread_only === 'true') result = result.is('read_at', null);
    return result;
  };

  router.get('/', async (req, res) => {
    const filters = listSchema.parse(req.query);
    const scopes = await resolveScopes(req.studentAuth!.authId, filters.institute_id);
    const db = userDb(req.studentAuth!.accessToken);
    const take = filters.offset + filters.limit;
    const pages = await Promise.all(scopes.map(async (scope) => {
      let query = applyCommonFilters(db.from('institute_notifications').select('id,institute_id,student_id,notification_type,title,message,action_data,read_at,created_at,expires_at', { count: 'exact' }), scope, filters);
      if (filters.category && !canReadType(scope, filters.category)) return { rows: [] as NotificationRow[], count: 0 };
      const disabledTypes = [...(!scope.academicEnabled ? academicTypes : []), ...(!scope.feesEnabled ? financialTypes : [])];
      if (disabledTypes.length && !filters.category) query = query.not('notification_type', 'in', `(${disabledTypes.join(',')})`);
      const { data, error, count } = await query.order('created_at', { ascending: false }).order('id', { ascending: false }).range(0, Math.max(0, take - 1));
      if (error) throw new AppError(500, 'NOTIFICATIONS_LIST_FAILED', 'Unable to load notifications');
      return { rows: (data ?? []) as NotificationRow[], count: count ?? 0 };
    }));
    const rows = pages.flatMap((page) => page.rows).sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));
    const selected = rows.slice(filters.offset, filters.offset + filters.limit);
    return res.status(200).json({ data: { notifications: selected.map(({ student_id: _studentId, ...row }) => ({ ...row, category: normalizeStudentNotificationCategory(row.notification_type) })) },
      pagination: { total: pages.reduce((sum, page) => sum + page.count, 0), limit: filters.limit, offset: filters.offset } });
  });

  router.get('/unread-count', async (req, res) => {
    const query = z.object({ institute_id: uuid.optional(), category: z.string().trim().min(1).max(80).optional() }).strict().parse(req.query);
    const scopes = await resolveScopes(req.studentAuth!.authId, query.institute_id);
    const db = userDb(req.studentAuth!.accessToken); const now = new Date().toISOString();
    const counts = await Promise.all(scopes.map(async (scope) => {
      if (query.category && !canReadType(scope, query.category)) return { institute_id: scope.instituteId, unread_count: 0 };
      let request = db.from('institute_notifications').select('id', { count: 'exact', head: true }).eq('institute_id', scope.instituteId).eq('student_id', scope.studentId).is('read_at', null).or(`expires_at.is.null,expires_at.gt.${now}`);
      if (query.category) {
        const notificationTypes = resolveStudentNotificationTypeFilter(query.category);
        request = notificationTypes.length === 1
          ? request.eq('notification_type', notificationTypes[0]!)
          : request.in('notification_type', [...notificationTypes]);
      }
      const disabled = [...(!scope.academicEnabled ? academicTypes : []), ...(!scope.feesEnabled ? financialTypes : [])];
      if (disabled.length && !query.category) request = request.not('notification_type', 'in', `(${disabled.join(',')})`);
      const { count, error } = await request;
      if (error) throw new AppError(500, 'NOTIFICATIONS_COUNT_FAILED', 'Unable to count unread notifications');
      return { institute_id: scope.instituteId, unread_count: count ?? 0 };
    }));
    return res.status(200).json({ data: { unread_count: counts.reduce((sum, item) => sum + item.unread_count, 0), institutes: counts } });
  });

  router.patch('/:notificationId/read', async (req, res) => {
    const notificationId = uuid.parse(req.params.notificationId);
    const instituteId = req.query.institute_id ? uuid.parse(req.query.institute_id) : undefined;
    const scopes = await resolveScopes(req.studentAuth!.authId, instituteId);
    const db = userDb(req.studentAuth!.accessToken); const now = new Date().toISOString();
    for (const scope of scopes) {
      const { data: row, error: lookupError } = await db.from('institute_notifications').select('id,notification_type').eq('id', notificationId).eq('institute_id', scope.instituteId).eq('student_id', scope.studentId).or(`expires_at.is.null,expires_at.gt.${now}`).maybeSingle();
      if (lookupError) throw new AppError(500, 'NOTIFICATION_UPDATE_FAILED', 'Unable to update notification');
      if (!row || !canReadType(scope, row.notification_type)) continue;
      const { data, error } = await db.from('institute_notifications').update({ read_at: now }).eq('id', notificationId).eq('institute_id', scope.instituteId).eq('student_id', scope.studentId).or(`expires_at.is.null,expires_at.gt.${now}`).select('id,read_at').maybeSingle();
      if (error) throw new AppError(500, 'NOTIFICATION_UPDATE_FAILED', 'Unable to update notification');
      if (!data) throw new AppError(404, 'NOTIFICATION_NOT_FOUND', 'Notification not found');
      return res.status(200).json({ data: { notification: data } });
    }
    throw new AppError(404, 'NOTIFICATION_NOT_FOUND', 'Notification not found');
  });

  router.post('/read', async (req, res) => {
    const body = idsSchema.parse(req.body); const scopes = await resolveScopes(req.studentAuth!.authId, body.institute_id);
    const db = userDb(req.studentAuth!.accessToken); const now = new Date().toISOString(); let updated = 0;
    for (const scope of scopes) {
      const { data: rows, error } = await db.from('institute_notifications').select('id,notification_type').in('id', body.notification_ids).eq('institute_id', scope.instituteId).eq('student_id', scope.studentId).is('read_at', null).or(`expires_at.is.null,expires_at.gt.${now}`);
      if (error) throw new AppError(500, 'NOTIFICATION_UPDATE_FAILED', 'Unable to mark notifications as read');
      const ids = (rows ?? []).filter((row) => canReadType(scope, row.notification_type)).map((row) => row.id);
      if (!ids.length) continue;
      const result = await db.from('institute_notifications').update({ read_at: now }).in('id', ids).eq('institute_id', scope.instituteId).eq('student_id', scope.studentId).is('read_at', null).or(`expires_at.is.null,expires_at.gt.${now}`).select('id');
      if (result.error) throw new AppError(500, 'NOTIFICATION_UPDATE_FAILED', 'Unable to mark notifications as read');
      updated += result.data?.length ?? 0;
    }
    return res.status(200).json({ data: { updated_count: updated } });
  });

  router.post('/read-all', async (req, res) => {
    const query = readAllQuerySchema.parse(req.query); const scopes = await resolveScopes(req.studentAuth!.authId, query.institute_id);
    const db = userDb(req.studentAuth!.accessToken); const now = new Date().toISOString(); let updated = 0;
    for (const scope of scopes) {
      const { data: rows, error } = await db.from('institute_notifications').select('id,notification_type').eq('institute_id', scope.instituteId).eq('student_id', scope.studentId).is('read_at', null).or(`expires_at.is.null,expires_at.gt.${now}`);
      if (error) throw new AppError(500, 'NOTIFICATION_UPDATE_FAILED', 'Unable to mark notifications as read');
      const ids = (rows ?? []).filter((row) => canReadType(scope, row.notification_type)).map((row) => row.id);
      if (!ids.length) continue;
      const result = await db.from('institute_notifications').update({ read_at: now }).in('id', ids).eq('institute_id', scope.instituteId).eq('student_id', scope.studentId).is('read_at', null).or(`expires_at.is.null,expires_at.gt.${now}`).select('id');
      if (result.error) throw new AppError(500, 'NOTIFICATION_UPDATE_FAILED', 'Unable to mark notifications as read');
      updated += result.data?.length ?? 0;
    }
    return res.status(200).json({ data: { updated_count: updated } });
  });

  return router;
};
