import { type RequestHandler, Router } from 'express';
import { z } from 'zod';
import { userDb } from '../../../config/db.js';
import { requireInstituteAuthorization } from '../../../middleware/institute-authorization.middleware.js';
import { requireInstituteAuth } from '../../../middleware/institute-auth.middleware.js';
import { requireInstituteContext } from '../../../middleware/institute-context.middleware.js';
import { AppError } from '../../../middleware/error.middleware.js';

const pageSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
  read_status: z.enum(['all', 'read', 'unread']).default('all'),
  notification_type: z.string().trim().min(1).max(80).optional(),
}).strict();
const idSchema = z.uuid();
const bulkSchema = z.object({ notification_ids: z.array(z.uuid()).min(1).max(100) }).strict();
const safeActionData = z.record(z.string(), z.unknown());

/** Institute-member notifications are recipient scoped; no permission key is needed. */
export type MemberNotificationsRouterOptions = {
  authMiddleware?: RequestHandler;
  contextMiddleware?: RequestHandler;
};

export const createMemberNotificationsRouter = (options: MemberNotificationsRouterOptions = {}): Router => {
  const router = Router({ mergeParams: true });
  const authorize = options.authMiddleware || options.contextMiddleware
    ? [options.authMiddleware ?? requireInstituteAuth, options.contextMiddleware ?? requireInstituteContext]
    : requireInstituteAuthorization({ requireSubscription: false });

  router.get('/notifications', ...authorize, async (req, res) => {
    const parsed = pageSchema.safeParse(req.query);
    if (!parsed.success) throw new AppError(400, 'VALIDATION_ERROR', 'Invalid notification filters');
    const { limit, offset, read_status, notification_type } = parsed.data;
    const context = req.instituteContext;
    if (!context) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
    const db = userDb(req.instituteAuth!.accessToken);
    const now = new Date().toISOString();
    let query = db.from('institute_notifications')
      .select('id,institute_id,member_id,notification_type,title,message,action_data,read_at,created_at,expires_at', { count: 'exact' })
      .eq('institute_id', context.instituteId).eq('member_id', context.memberId)
      .or(`expires_at.is.null,expires_at.gt.${now}`);
    if (read_status === 'read') query = query.not('read_at', 'is', null);
    if (read_status === 'unread') query = query.is('read_at', null);
    if (notification_type) query = query.eq('notification_type', notification_type);
    const { data, error, count } = await query.order('created_at', { ascending: false }).order('id', { ascending: false }).range(offset, offset + limit - 1);
    if (error) throw new AppError(500, 'DATABASE_ERROR', 'Unable to load notifications');
    const notifications = (data ?? []).map((row) => ({ ...row, action_data: safeActionData.parse(row.action_data) }));
    res.json({ data: { notifications, pagination: { limit, offset, total: count ?? 0, has_more: offset + notifications.length < (count ?? 0) } } });
  });

  router.get('/notifications/unread-count', ...authorize, async (req, res) => {
    const type = typeof req.query.notification_type === 'string' ? req.query.notification_type : undefined;
    if (req.query.notification_type !== undefined && (!type || type.length > 80)) throw new AppError(400, 'VALIDATION_ERROR', 'Invalid notification type');
    const context = req.instituteContext;
    if (!context) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
    let query = userDb(req.instituteAuth!.accessToken).from('institute_notifications').select('id', { count: 'exact', head: true })
      .eq('institute_id', context.instituteId).eq('member_id', context.memberId).is('read_at', null)
      .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`);
    if (type) query = query.eq('notification_type', type);
    const { count, error } = await query;
    if (error) throw new AppError(500, 'DATABASE_ERROR', 'Unable to count notifications');
    res.json({ data: { unread_count: count ?? 0 } });
  });

  router.patch('/notifications/:id/read', ...authorize, async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) throw new AppError(400, 'VALIDATION_ERROR', 'Invalid notification ID');
    const context = req.instituteContext;
    if (!context) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
    const db = userDb(req.instituteAuth!.accessToken);
    const now = new Date().toISOString();
    const base = db.from('institute_notifications').select('id,read_at').eq('id', id.data).eq('institute_id', context.instituteId).eq('member_id', context.memberId).or(`expires_at.is.null,expires_at.gt.${now}`);
    const { data: existing, error: lookupError } = await base.maybeSingle();
    if (lookupError) throw new AppError(500, 'DATABASE_ERROR', 'Unable to load notification');
    if (!existing) throw new AppError(404, 'NOT_FOUND', 'Notification not found');
    if (existing.read_at) return res.json({ data: { id: existing.id, read_at: existing.read_at } });
    const readAt = now;
    const { data, error } = await db.from('institute_notifications').update({ read_at: readAt }).eq('id', id.data).eq('institute_id', context.instituteId).eq('member_id', context.memberId).is('read_at', null).or(`expires_at.is.null,expires_at.gt.${now}`).select('id,read_at').maybeSingle();
    if (error) throw new AppError(500, 'DATABASE_ERROR', 'Unable to update notification');
    if (data) return res.json({ data });
    const { data: current, error: currentError } = await db.from('institute_notifications').select('id,read_at')
      .eq('id', id.data).eq('institute_id', context.instituteId).eq('member_id', context.memberId).maybeSingle();
    if (currentError) throw new AppError(500, 'DATABASE_ERROR', 'Unable to load notification');
    res.json({ data: current ?? { id: existing.id, read_at: readAt } });
  });

  router.post('/notifications/read', ...authorize, async (req, res) => {
    const body = bulkSchema.safeParse(req.body);
    if (!body.success) throw new AppError(400, 'VALIDATION_ERROR', 'Provide between 1 and 100 notification IDs');
    const context = req.instituteContext;
    if (!context) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
    const ids = [...new Set(body.data.notification_ids)];
    const now = new Date().toISOString();
    const { data, error } = await userDb(req.instituteAuth!.accessToken).from('institute_notifications').update({ read_at: now })
      .in('id', ids).eq('institute_id', context.instituteId).eq('member_id', context.memberId).is('read_at', null)
      .or(`expires_at.is.null,expires_at.gt.${now}`).select('id,read_at');
    if (error) throw new AppError(500, 'DATABASE_ERROR', 'Unable to update notifications');
    res.json({ data: { updated_count: data?.length ?? 0, notifications: data ?? [] } });
  });

  router.post('/notifications/read-all', ...authorize, async (req, res) => {
    const context = req.instituteContext;
    if (!context) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
    const now = new Date().toISOString();
    const { data, error } = await userDb(req.instituteAuth!.accessToken).from('institute_notifications').update({ read_at: now })
      .eq('institute_id', context.instituteId).eq('member_id', context.memberId).is('read_at', null)
      .or(`expires_at.is.null,expires_at.gt.${now}`).select('id,read_at');
    if (error) throw new AppError(500, 'DATABASE_ERROR', 'Unable to update notifications');
    res.json({ data: { updated_count: data?.length ?? 0 } });
  });
  return router;
};
