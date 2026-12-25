import { createHash, randomBytes } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import { adminDb, userDb } from '../../config/db.js';
import { env } from '../../config/env.js';
import { AppError } from '../../middleware/error.middleware.js';
import { requireInstituteAuth } from '../../middleware/institute-auth.middleware.js';
import { requireInstituteContext } from '../../middleware/institute-context.middleware.js';
import { requireInstitutePermission } from '../../middleware/institute-rbac.middleware.js';
import { requireActiveSubscription, requireFeatureEntitlement } from '../../middleware/subscription.middleware.js';
import { rateLimit } from '../../middleware/rate-limit.middleware.js';
import { subscriptionsService } from '../platform/subscriptions/index.js';
import { WEBSITE_MEDIA_BUCKET, WEBSITE_MEDIA_MAX_BYTES } from './website-assets.service.js';
import { composeWebsiteSnapshot } from './website-composition.service.js';

type Db = SupabaseClient;
const db = () => adminDb() as unknown as Db;
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const opaque = () => randomBytes(32).toString('base64url');
const router = Router({ mergeParams: true });
const managementRouter = Router({ mergeParams: true });
const issueLimit = rateLimit({ windowMs: 60_000, max: 10, getKey: (req) => `website-preview-issue:${req.instituteAuth?.authId ?? req.ip}` });
const exchangeLimit = rateLimit({ windowMs: 60_000, max: 20, getKey: (req) => `website-preview-exchange:${req.ip ?? 'unknown'}` });
const accessLimit = rateLimit({ windowMs: 60_000, max: 120, getKey: (req) => `website-preview-access:${hash(req.header('authorization') ?? req.ip ?? 'unknown')}` });
const privateHeaders = (res: Response) => {
  res.set({ 'Cache-Control': 'private, no-store, max-age=0', Pragma: 'no-cache', 'X-Robots-Tag': 'noindex, nofollow, noarchive', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox" });
};
const auth = [requireInstituteAuth, requireInstituteContext];

async function currentEligibility(instituteId: string, memberId: string, authSessionId: string) {
  const service = db();
  const [session, member, institute, website] = await Promise.all([
    service.from('institute_auth_sessions').select('id,auth_id,expires_at,revoked_at').eq('id', authSessionId).maybeSingle(),
    service.from('institute_members').select('id,status,auth_id').eq('institute_id', instituteId).eq('id', memberId).maybeSingle(),
    service.from('institutes').select('id,status,owner_member_id').eq('id', instituteId).maybeSingle(),
    service.from('institute_websites').select('id,institute_id,slug,draft_config,draft_revision,status,published_revision,first_published_at,published_at,unpublished_at').eq('institute_id', instituteId).maybeSingle(),
  ]);
  if (session.error || member.error || institute.error || website.error) throw new AppError(503, 'WEBSITE_PREVIEW_UNAVAILABLE', 'Website preview is temporarily unavailable');
  const crmSession = session.data;
  if (!crmSession || crmSession.revoked_at || new Date(crmSession.expires_at).getTime() <= Date.now() || !member.data || member.data.status !== 'active' || member.data.auth_id !== crmSession.auth_id || !institute.data || institute.data.status !== 'active' || !website.data) throw new AppError(403, 'WEBSITE_PREVIEW_ACCESS_REVOKED', 'Website preview access is no longer available');
  const authAccount = await service.from('institute_auth').select('status').eq('id', crmSession.auth_id).maybeSingle();
  if (authAccount.error || authAccount.data?.status !== 'active') throw new AppError(403, 'WEBSITE_PREVIEW_ACCESS_REVOKED', 'Website preview access is no longer available');
  const owner = institute.data.owner_member_id === memberId;
  if (!owner) {
    const roles = await service.from('institute_member_roles').select('role_id,institute_roles!inner(status)').eq('institute_id', instituteId).eq('member_id', memberId).eq('institute_roles.status', 'active');
    if (roles.error) throw new AppError(503, 'WEBSITE_PREVIEW_UNAVAILABLE', 'Website preview is temporarily unavailable');
    const roleIds = (roles.data ?? []).map((row) => row.role_id);
    if (!roleIds.length) throw new AppError(403, 'WEBSITE_PREVIEW_ACCESS_REVOKED', 'Website preview access is no longer available');
    const permissionRows = await service.from('institute_role_permissions').select('institute_permissions!inner(key)').eq('institute_id', instituteId).in('role_id', roleIds);
    if (permissionRows.error) throw new AppError(503, 'WEBSITE_PREVIEW_UNAVAILABLE', 'Website preview is temporarily unavailable');
    const permissions = new Set((permissionRows.data ?? []).map((row) => (row.institute_permissions as unknown as { key: string }).key));
    if (!['website.read', 'website.preview', 'website.content.read'].every((permission) => permissions.has(permission))) throw new AppError(403, 'WEBSITE_PREVIEW_ACCESS_REVOKED', 'Website preview access is no longer available');
  }
  const entitlement = await subscriptionsService.resolveEffectiveForInstitute(instituteId);
  if (!entitlement?.business_operations_enabled || !entitlement.entitlements.some((item) => item.feature_key === 'website.enabled' && item.is_enabled)) throw new AppError(403, 'WEBSITE_PREVIEW_ACCESS_REVOKED', 'Website preview access is no longer available');
  return { website: website.data, institute: institute.data };
}

async function findSession(credential: string) {
  if (!credential || credential.length > 100) throw new AppError(401, 'WEBSITE_PREVIEW_SESSION_INVALID', 'Preview session is invalid or expired');
  const { data, error } = await db().from('website_preview_sessions').select('id,institute_id,website_id,member_id,crm_auth_session_id,preview_expires_at,revoked_at').eq('credential_hash', hash(credential)).maybeSingle();
  if (error || !data || data.revoked_at || !data.preview_expires_at || new Date(data.preview_expires_at).getTime() <= Date.now()) throw new AppError(401, 'WEBSITE_PREVIEW_SESSION_INVALID', 'Preview session is invalid or expired');
  const current = await currentEligibility(data.institute_id, data.member_id, data.crm_auth_session_id);
  if (current.website.id !== data.website_id) throw new AppError(401, 'WEBSITE_PREVIEW_SESSION_INVALID', 'Preview session is invalid or expired');
  return { session: data, ...current };
}

managementRouter.post('/preview-sessions', ...auth, issueLimit, requireInstitutePermission('website.read'), requireInstitutePermission('website.preview'), requireInstitutePermission('website.content.read'), requireActiveSubscription, requireFeatureEntitlement('website.enabled'), async (req, res) => {
  privateHeaders(res);
  const body = req.body as { expected_revision?: unknown } | undefined;
  const expected = body?.expected_revision;
  if (typeof expected !== 'number' || !Number.isSafeInteger(expected) || expected < 1 || Object.keys(req.body ?? {}).some((key) => key !== 'expected_revision')) throw new AppError(400, 'VALIDATION_ERROR', 'A valid expected_revision is required');
  const instituteId = req.instituteContext!.instituteId;
  const website = await (userDb(req.instituteAuth!.accessToken) as unknown as Db).from('institute_websites').select('id,draft_revision').eq('institute_id', instituteId).maybeSingle();
  if (website.error) throw website.error;
  if (!website.data) throw new AppError(404, 'WEBSITE_NOT_CONFIGURED', 'Initialize the website first');
  if (website.data.draft_revision !== expected) throw new AppError(409, 'WEBSITE_DRAFT_REVISION_CONFLICT', 'Website content changed; reload before previewing');
  await db().from('website_preview_sessions').delete().eq('institute_id', instituteId).or(`and(ticket_expires_at.lt.${new Date(Date.now() - 86_400_000).toISOString()},ticket_consumed_at.is.null),and(preview_expires_at.lt.${new Date(Date.now() - 86_400_000).toISOString()},preview_expires_at.not.is.null),and(revoked_at.lt.${new Date(Date.now() - 86_400_000).toISOString()},revoked_at.not.is.null)`);
  const ticket = opaque();
  const expiresAt = new Date(Date.now() + 120_000).toISOString();
  const { data: session, error } = await db().from('website_preview_sessions').insert({ institute_id: instituteId, website_id: website.data.id, member_id: req.instituteContext!.memberId, crm_auth_session_id: req.instituteAuth!.sessionId, ticket_hash: hash(ticket), ticket_expires_at: expiresAt }).select('id').single();
  if (error) throw error;
  res.status(201).json({ data: { session_id: session.id, ticket, expires_in_seconds: 120, preview_origin: new URL(env.WEBSITE_PREVIEW_ORIGIN).origin } });
});

router.post('/exchange', exchangeLimit, async (req, res) => {
  privateHeaders(res);
  const ticket = typeof req.body?.ticket === 'string' ? req.body.ticket : '';
  if (!/^[A-Za-z0-9_-]{43}$/.test(ticket)) throw new AppError(401, 'WEBSITE_PREVIEW_TICKET_INVALID', 'Preview ticket is invalid or expired');
  const { data: ticketRow, error: ticketError } = await db().from('website_preview_sessions').select('id,institute_id,member_id,crm_auth_session_id,website_id,ticket_expires_at,ticket_consumed_at,revoked_at').eq('ticket_hash', hash(ticket)).maybeSingle();
  if (ticketError || !ticketRow || ticketRow.ticket_consumed_at || ticketRow.revoked_at || new Date(ticketRow.ticket_expires_at).getTime() <= Date.now()) throw new AppError(401, 'WEBSITE_PREVIEW_TICKET_INVALID', 'Preview ticket is invalid or expired');
  try {
    await currentEligibility(ticketRow.institute_id, ticketRow.member_id, ticketRow.crm_auth_session_id);
  } catch (error) {
    if (error instanceof AppError && error.status === 403) throw new AppError(401, 'WEBSITE_PREVIEW_TICKET_INVALID', 'Preview ticket is invalid or expired');
    throw error;
  }
  const credential = opaque();
  const { data, error } = await db().rpc('consume_website_preview_ticket' as never, { p_ticket_hash: hash(ticket), p_credential_hash: hash(credential) } as never);
  if (error || !data || (Array.isArray(data) && data.length !== 1)) throw new AppError(401, 'WEBSITE_PREVIEW_TICKET_INVALID', 'Preview ticket is invalid or expired');
  res.json({ data: { preview_credential: credential, expires_in_seconds: 600, preview_origin: new URL(env.WEBSITE_PREVIEW_ORIGIN).origin, cookie: { http_only: true, secure: new URL(env.WEBSITE_PREVIEW_ORIGIN).protocol === 'https:', same_site: 'none', partitioned: true, path: '/preview', domain: null, max_age_seconds: 600 } } });
});

router.get('/current', accessLimit, async (req, res) => {
  privateHeaders(res);
  const token = req.header('authorization')?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1] ?? '';
  const { session, website, institute } = await findSession(token);
  const composed = await composeWebsiteSnapshot({ db: db(), website: website as never, institute: institute as unknown as Record<string, unknown>, preview: true });
  res.json({ data: { website: { id: website.id, slug: website.slug, status: website.status }, draft_revision: website.draft_revision, snapshot: composed.snapshot, asset_url_template: '/v1/public/website-previews/assets/{assetId}', validation: { errors: composed.errors, warnings: composed.warnings, suppressed: composed.suppressed }, expires_at: session.preview_expires_at } });
});

router.get('/assets/:assetId', accessLimit, async (req, res) => {
  privateHeaders(res);
  const token = req.header('authorization')?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1] ?? '';
  const { session, website, institute } = await findSession(token);
  const assetId = req.params.assetId;
  const composed = await composeWebsiteSnapshot({ db: db(), website: website as never, institute: institute as unknown as Record<string, unknown>, preview: true });
  if (!composed.snapshot.asset_references.some((asset) => asset.id === assetId)) throw new AppError(404, 'WEBSITE_PREVIEW_ASSET_NOT_FOUND', 'Preview asset is unavailable');
  const service = db();
  const { data: asset, error: assetError } = await service.from('website_assets').select('id,file_id,status,institute_id,website_id').eq('id', assetId).eq('website_id', session.website_id).eq('institute_id', session.institute_id).maybeSingle();
  if (assetError) throw assetError;
  if (!asset || asset.status !== 'available') throw new AppError(404, 'WEBSITE_PREVIEW_ASSET_NOT_FOUND', 'Preview asset is unavailable');
  const { data: file, error: fileError } = await service.from('shared_files').select('storage_key,mime_type,size_bytes,status,visibility,deleted_at,storage_provider').eq('id', asset.file_id).eq('institute_id', session.institute_id).maybeSingle();
  if (fileError) throw fileError;
  if (!file || file.storage_provider !== 'supabase-storage' || file.status !== 'available' || file.visibility !== 'private' || file.deleted_at || file.storage_key !== `${session.institute_id}/${session.website_id}/${asset.file_id}` || !['image/jpeg', 'image/png', 'image/webp'].includes(file.mime_type) || file.size_bytes < 1 || file.size_bytes > WEBSITE_MEDIA_MAX_BYTES) throw new AppError(404, 'WEBSITE_PREVIEW_ASSET_NOT_FOUND', 'Preview asset is unavailable');
  const { data: blob, error: storageError } = await service.storage.from(WEBSITE_MEDIA_BUCKET).download(file.storage_key);
  if (storageError || !blob || blob.size !== file.size_bytes || blob.size > WEBSITE_MEDIA_MAX_BYTES) throw new AppError(404, 'WEBSITE_PREVIEW_ASSET_NOT_FOUND', 'Preview asset is unavailable');
  res.set({ 'Content-Type': file.mime_type, 'Content-Length': String(blob.size), 'Content-Disposition': 'inline', 'Cache-Control': 'private, no-store, max-age=0' });
  res.status(200).send(Buffer.from(await blob.arrayBuffer()));
});

managementRouter.delete('/preview-sessions/:sessionId', ...auth, requireInstitutePermission('website.read'), requireInstitutePermission('website.preview'), async (req: Request, res: Response) => {
  privateHeaders(res);
  const sessionId = req.params.sessionId;
  if (typeof sessionId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sessionId)) throw new AppError(400, 'VALIDATION_ERROR', 'A valid preview session ID is required');
  const { data, error } = await db().from('website_preview_sessions').update({ revoked_at: new Date().toISOString() }).eq('id', sessionId).eq('institute_id', req.instituteContext!.instituteId).eq('member_id', req.instituteContext!.memberId).is('revoked_at', null).select('id').maybeSingle();
  if (error) throw error;
  if (!data) throw new AppError(404, 'WEBSITE_PREVIEW_SESSION_NOT_FOUND', 'Preview session was not found');
  res.status(204).end();
});

export const websitePreviewSessionsRouter = router;
export const websitePreviewManagementRouter = managementRouter;
