import { randomBytes, randomUUID, createHash } from 'node:crypto';
import argon2 from 'argon2';
import { Router, type Response } from 'express';
import { z } from 'zod';
import { adminDb } from '../../../config/db.js';
import { env } from '../../../config/env.js';
import { AppError } from '../../../middleware/error.middleware.js';
import { requireStudentAuth } from '../../../middleware/student-auth.middleware.js';
import { rateLimit } from '../../../middleware/rate-limit.middleware.js';
import { emailService } from '../../../shared/email.service.js';
import { logger } from '../../../shared/logger.js';
import { signJwt } from '../../../utils/jwt.js';

const issuer = 'studentconnect:student-auth';
const hash = (v: string) => createHash('sha256').update(v).digest('hex');
const secret = () => { if (!env.SUPABASE_JWT_SECRET) throw new Error('SUPABASE_JWT_SECRET must be configured'); return env.SUPABASE_JWT_SECRET; };
const password = z.string().min(10).max(128);
const send = (res: Response, status: number, data: unknown) => res.status(status).json({ data });
const setRefreshCookie = (res: Response, token: string) => res.cookie(env.STUDENT_REFRESH_COOKIE_NAME, token, { httpOnly: true, secure: env.NODE_ENV === 'production', sameSite: 'lax', path: '/v1/auth/student', maxAge: 30 * 86400000 });
const clearRefreshCookie = (res: Response) => res.clearCookie(env.STUDENT_REFRESH_COOKIE_NAME, { httpOnly: true, secure: env.NODE_ENV === 'production', sameSite: 'lax', path: '/v1/auth/student' });
const dbError = () => new AppError(500, 'STUDENT_AUTH_FAILURE', 'Unable to complete student authentication request');

async function issue(authId: string, meta: { ip: string | null; ua: string | null }) {
  const db = adminDb(); const id = randomUUID(); const raw = randomBytes(48).toString('base64url');
  const expires = new Date(Date.now() + 30 * 86400000).toISOString();
  const { error } = await db.from('student_auth_sessions').insert({ id, auth_id: authId, refresh_token_hash: hash(raw), expires_at: expires, ip_address: meta.ip, user_agent: meta.ua });
  if (error) throw dbError();
  const now = Math.floor(Date.now() / 1000), ttl = 900;
  return { access_token: signJwt({ sub: authId, aud: 'authenticated', role: 'authenticated', iss: issuer, iat: now, exp: now + ttl, session_id: id, app_metadata: { actor_type: 'student' } }, secret()), token_type: 'Bearer', expires_in: ttl, refresh_token: raw, session: { id, expires_at: expires } };
}

export interface StudentEmailNotice { to: string; subject: string; text: string; html: string; }
export interface StudentAuthRouterOptions { sendEmail?: (notice: StudentEmailNotice) => Promise<void> | void; rateLimitEnabled?: boolean; }
export const createStudentAuthRouter = (options: StudentAuthRouterOptions = {}): Router => {
  const sendEmail = options.sendEmail ?? (async (notice: StudentEmailNotice) => { await emailService.sendMail(notice); });
  const r = Router(); const limiter = rateLimit({ windowMs: 15 * 60_000, max: 10, enabled: options.rateLimitEnabled });
  r.post('/login', limiter, async (req, res) => {
    const b = z.object({ identifier: z.string().trim().min(1).max(320), password: z.string().min(1).max(128) }).parse(req.body);
    const identifier = b.identifier.toLowerCase(); const db = adminDb();
    const q = identifier.includes('@') ? db.from('student_auth').select('*').eq('email', identifier).eq('status', 'active').not('email_verified_at', 'is', null) : db.from('student_auth').select('*').eq('login_code', b.identifier).eq('status', 'active');
    const { data: account, error } = await q.maybeSingle(); if (error) throw dbError();
    const valid = account?.password_hash ? await argon2.verify(account.password_hash, b.password).catch(() => false) : await argon2.verify(await argon2.hash('studentconnect-invalid-login-guard'), b.password).catch(() => false);
    if (!account || !valid) throw new AppError(401, 'INVALID_CREDENTIALS', 'Login identifier or password is incorrect');
    const tokens = await issue(account.id, { ip: req.ip ?? null, ua: req.get('user-agent') ?? null });
    await db.from('student_auth').update({ last_login_at: new Date().toISOString() }).eq('id', account.id);
    setRefreshCookie(res, tokens.refresh_token); send(res, 200, { ...tokens, account: { id: account.id, login_code: account.login_code, email: account.email } });
  });
  r.post('/refresh', limiter, async (req, res) => {
    const b = z.object({ refresh_token: z.string().min(1).optional() }).parse(req.body ?? {}); const token = b.refresh_token ?? req.cookies?.[env.STUDENT_REFRESH_COOKIE_NAME];
    if (!b.refresh_token && req.cookies?.[env.STUDENT_REFRESH_COOKIE_NAME]) {
      const origin = req.get('origin');
      const allowedOrigins = env.CORS_ORIGINS.split(',').map((value) => value.trim()).filter(Boolean);
      if (!origin || !allowedOrigins.includes(origin)) throw new AppError(403, 'CSRF_ORIGIN_REJECTED', 'Cookie refresh requires an allowed request origin');
    }
    if (!token) throw new AppError(401, 'INVALID_SESSION', 'Refresh token is invalid');
    const db = adminDb(); const { data, error } = await db.from('student_auth_sessions').select('id,auth_id,expires_at,revoked_at,student_auth!inner(status)').eq('refresh_token_hash', hash(token)).maybeSingle();
    if (error || !data || Date.parse(data.expires_at) <= Date.now() || data.student_auth.status !== 'active') throw new AppError(401, 'INVALID_SESSION', 'Refresh token is invalid');
    if (data.revoked_at) { await db.from('student_auth_sessions').update({ revoked_at: new Date().toISOString() }).eq('auth_id', data.auth_id).is('revoked_at', null); throw new AppError(401, 'REFRESH_REUSE_DETECTED', 'Refresh token reuse detected; sessions were revoked'); }
    const { data: consumed, error: revokeError } = await db.from('student_auth_sessions').update({ revoked_at: new Date().toISOString() }).eq('id', data.id).is('revoked_at', null).select('id').maybeSingle(); if (revokeError) throw dbError(); if (!consumed) throw new AppError(401, 'INVALID_SESSION', 'Refresh token is invalid');
    const tokens = await issue(data.auth_id, { ip: req.ip ?? null, ua: req.get('user-agent') ?? null }); setRefreshCookie(res, tokens.refresh_token); send(res, 200, tokens);
  });
  r.post('/logout', requireStudentAuth, async (req, res) => { const { error } = await adminDb().from('student_auth_sessions').update({ revoked_at: new Date().toISOString() }).eq('id', req.studentAuth!.sessionId).is('revoked_at', null); if (error) throw dbError(); clearRefreshCookie(res); send(res, 200, { logged_out: true }); });
  r.get('/me', requireStudentAuth, async (req, res) => { const { data, error } = await adminDb().from('students').select('id,institute_id,student_code,first_name,last_name,status').eq('auth_id', req.studentAuth!.authId).eq('status', 'active'); if (error) throw dbError(); send(res, 200, { auth_id: req.studentAuth!.authId, memberships: data ?? [] }); });
  r.get('/sessions', requireStudentAuth, async (req, res) => { const { data, error } = await adminDb().from('student_auth_sessions').select('id,ip_address,user_agent,created_at,last_used_at,expires_at,revoked_at').eq('auth_id', req.studentAuth!.authId).order('created_at', { ascending: false }); if (error) throw dbError(); send(res, 200, { sessions: data ?? [] }); });
  r.delete('/sessions/:sessionId', requireStudentAuth, async (req, res) => { const id = z.uuid().parse(req.params.sessionId); const { error } = await adminDb().from('student_auth_sessions').update({ revoked_at: new Date().toISOString() }).eq('id', id).eq('auth_id', req.studentAuth!.authId).is('revoked_at', null); if (error) throw dbError(); send(res, 200, { revoked: true }); });
  r.post('/change-password', requireStudentAuth, async (req, res) => { const b = z.object({ current_password: z.string().min(1), new_password: password }).parse(req.body); const db = adminDb(); const { data, error } = await db.from('student_auth').select('password_hash').eq('id', req.studentAuth!.authId).single(); if (error || !data.password_hash || !await argon2.verify(data.password_hash, b.current_password).catch(() => false)) throw new AppError(401, 'INVALID_CREDENTIALS', 'Current password is incorrect'); const { data: changed, error: changeError } = await db.rpc('service_change_student_password', { p_auth_id: req.studentAuth!.authId, p_password_hash: await argon2.hash(b.new_password), p_keep_session_id: req.studentAuth!.sessionId }); if (changeError) throw dbError(); if (!changed) throw new AppError(401, 'INVALID_SESSION', 'Student account is unavailable'); send(res, 200, { changed: true }); });
  r.post('/activate', limiter, async (req, res) => { const b = z.object({ token: z.string().min(20), password }).parse(req.body); const db = adminDb(); const { data, error } = await db.from('student_auth').select('id,email,activation_expires_at').eq('activation_token_hash', hash(b.token)).maybeSingle(); if (error || !data || !data.activation_expires_at || Date.parse(data.activation_expires_at) <= Date.now()) throw new AppError(400, 'ACTIVATION_INVALID', 'Activation credential is invalid or expired'); const { data: used, error: consumeError } = await db.from('student_auth').update({ password_hash: await argon2.hash(b.password), status: 'active', email_verified_at: data.email ? new Date().toISOString() : null, activation_token_hash: null, activation_expires_at: null, updated_at: new Date().toISOString() }).eq('id', data.id).eq('activation_token_hash', hash(b.token)).select('id').maybeSingle(); if (consumeError || !used) throw new AppError(400, 'ACTIVATION_INVALID', 'Activation credential is invalid or expired'); send(res, 200, { activated: true }); });
  r.post('/forgot-password', limiter, async (req, res) => { const b = z.object({ email: z.string().email().max(320) }).parse(req.body); const db = adminDb(); const email = b.email.toLowerCase(); const { data } = await db.from('student_auth').select('id,email').eq('email', email).not('email_verified_at', 'is', null).maybeSingle(); if (data) { const token = randomBytes(32).toString('base64url'); const expires = new Date(Date.now() + 3600_000).toISOString(); await db.from('student_auth').update({ password_reset_token_hash: hash(token), password_reset_expires_at: expires }).eq('id', data.id); const base = process.env.STUDENT_PASSWORD_RESET_URL ?? 'http://localhost:3000/student/reset-password'; try { await sendEmail({ to: email, subject: 'Reset your StudentConnect password', text: `Use this temporary link to reset your password: ${base}?token=${encodeURIComponent(token)}. It expires in one hour.`, html: `<p><a href="${base}?token=${encodeURIComponent(token)}">Reset your StudentConnect password</a></p><p>This link expires in one hour.</p>` }); } catch (error) { logger.error({ authId: data.id, error }, 'Student password reset email delivery failed'); } } send(res, 200, { sent: true }); });
  r.post('/reset-password', limiter, async (req, res) => { const b = z.object({ token: z.string().min(20), password }).parse(req.body); const { data: changed, error } = await adminDb().rpc('service_consume_student_password_reset', { p_token_hash: hash(b.token), p_password_hash: await argon2.hash(b.password) }); if (error) throw dbError(); if (!changed) throw new AppError(400, 'RESET_INVALID', 'Password reset credential is invalid or expired'); send(res, 200, { reset: true }); });
  return r;
};
export const studentAuthRouter = createStudentAuthRouter();
