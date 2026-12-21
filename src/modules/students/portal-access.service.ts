import { createHash, randomBytes } from 'node:crypto';
import { adminDb } from '../../config/db.js';
import { AppError } from '../../middleware/error.middleware.js';
import { emailService } from '../../shared/email.service.js';
import { logger } from '../../shared/logger.js';

export interface StudentPortalAccessEmailNotice {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface StudentPortalAccessServiceOptions {
  sendEmail?: (notice: StudentPortalAccessEmailNotice) => Promise<void> | void;
}

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const dbError = () => new AppError(500, 'STUDENT_AUTH_FAILURE', 'Unable to complete student authentication request');

export const createStudentPortalAccessService = (options: StudentPortalAccessServiceOptions = {}) => {
  const sendEmail = options.sendEmail ?? (async (notice: StudentPortalAccessEmailNotice) => {
    await emailService.sendMail(notice);
  });

  return {
    get: async (instituteId: string, studentId: string) => {
      const { data: student, error } = await adminDb().from('students').select('id,auth_id,status').eq('id', studentId).eq('institute_id', instituteId).maybeSingle();
      if (error || !student) throw new AppError(404, 'STUDENT_NOT_FOUND', 'Student is unavailable');
      const { data: account, error: accountError } = student.auth_id
        ? await adminDb().from('student_auth').select('id,login_code,email,status,email_verified_at,last_login_at').eq('id', student.auth_id).maybeSingle()
        : { data: null, error: null };
      if (accountError) throw dbError();
      return { ...student, student_auth: account };
    },

    activate: async (instituteId: string, studentId: string, actorMemberId: string) => {
      const { data: student, error } = await adminDb().from('students').select('id,auth_id,email,status').eq('id', studentId).eq('institute_id', instituteId).maybeSingle();
      if (error || !student || student.status !== 'active') throw new AppError(404, 'STUDENT_NOT_FOUND', 'Student is unavailable');
      if (student.auth_id) throw new AppError(409, 'ACCOUNT_EXISTS', 'Student already has a portal account');
      const token = randomBytes(32).toString('base64url');
      const loginCode = `SC${randomBytes(8).toString('hex').toUpperCase()}`;
      const expires = new Date(Date.now() + 86400_000).toISOString();
      const { data: authId, error: createError } = await adminDb().rpc('service_activate_student_profile', {
        p_institute_id: instituteId,
        p_student_id: studentId,
        p_login_code: loginCode,
        p_activation_token_hash: hash(token),
        p_activation_expires_at: expires,
        p_actor_member_id: actorMemberId,
      });
      if (createError?.code === 'P0002') throw new AppError(404, 'STUDENT_NOT_FOUND', 'Student is unavailable');
      if (createError?.code === '23505') throw new AppError(409, 'ACCOUNT_EXISTS', 'Student already has a portal account');
      if (createError || !authId) throw dbError();

      if (student.email) {
        const url = `${process.env.STUDENT_ACTIVATION_URL ?? 'http://localhost:3000/student/activate'}?token=${encodeURIComponent(token)}`;
        try {
          await sendEmail({ to: student.email, subject: 'Activate StudentConnect access', text: `Login code: ${loginCode}\nSet your password: ${url}`, html: `<p>Login code: <strong>${loginCode}</strong></p><p><a href="${url}">Set your StudentConnect password</a></p>` });
        } catch (error) {
          logger.error({ authId, error }, 'Student activation email delivery failed');
        }
      }
      return { account_status: 'pending' as const, login_code: loginCode, activation_sent: Boolean(student.email), ...(!student.email ? { activation_token: token } : {}) };
    },

    regenerateActivation: async (instituteId: string, studentId: string, actorMemberId: string) => {
      const { data: student, error } = await adminDb().from('students').select('auth_id,email').eq('id', studentId).eq('institute_id', instituteId).maybeSingle();
      if (error || !student?.auth_id) throw new AppError(404, 'STUDENT_NOT_FOUND', 'Student portal account is unavailable');
      const { data: account, error: accountError } = await adminDb().from('student_auth').select('status').eq('id', student.auth_id).single();
      if (accountError || account.status !== 'pending') throw new AppError(409, 'ACCOUNT_NOT_PENDING', 'Student portal account is already active or unavailable');
      const token = randomBytes(32).toString('base64url');
      const expires = new Date(Date.now() + 86400_000).toISOString();
      const { error: updateError } = await adminDb().from('student_auth').update({ activation_token_hash: hash(token), activation_expires_at: expires }).eq('id', student.auth_id).eq('status', 'pending');
      if (updateError) throw dbError();
      if (student.email) {
        const url = `${process.env.STUDENT_ACTIVATION_URL ?? 'http://localhost:3000/student/activate'}?token=${encodeURIComponent(token)}`;
        try {
          await sendEmail({ to: student.email, subject: 'Activate StudentConnect access', text: `Set your StudentConnect password: ${url}`, html: `<p><a href="${url}">Set your StudentConnect password</a></p>` });
        } catch (error) {
          logger.error({ authId: student.auth_id, error }, 'Student activation email delivery failed');
        }
      }
      await adminDb().from('student_auth_events').insert({ auth_id: student.auth_id, institute_id: instituteId, actor_member_id: actorMemberId, event_type: 'activation_resent' });
      return { sent: Boolean(student.email), expires_at: expires, ...(!student.email ? { activation_token: token } : {}) };
    },

    setRestriction: async (instituteId: string, studentId: string, restricted: boolean, actorMemberId: string) => {
      const { data, error } = await adminDb().from('students').update({ status: restricted ? 'inactive' : 'active' }).eq('id', studentId).eq('institute_id', instituteId).select('id,auth_id,status').maybeSingle();
      if (error || !data) throw new AppError(404, 'STUDENT_NOT_FOUND', 'Student is unavailable');
      if (data.auth_id) await adminDb().from('student_auth_events').insert({ auth_id: data.auth_id, institute_id: instituteId, actor_member_id: actorMemberId, event_type: restricted ? 'access_restricted' : 'access_restored' });
      return { student_id: studentId, restricted };
    },

    issueRecovery: async (instituteId: string, studentId: string, actorMemberId: string) => {
      const { data: student, error } = await adminDb().from('students').select('auth_id').eq('id', studentId).eq('institute_id', instituteId).maybeSingle();
      if (error || !student?.auth_id) throw new AppError(404, 'STUDENT_NOT_FOUND', 'Student portal account is unavailable');
      const { data: account, error: accountError } = await adminDb().from('student_auth').select('email,email_verified_at,status').eq('id', student.auth_id).single();
      if (accountError || account.status !== 'active') throw new AppError(409, 'ACCOUNT_INACTIVE', 'Student portal account is unavailable');
      if (account.email && account.email_verified_at) throw new AppError(409, 'USE_EMAIL_RECOVERY', 'Student must use verified email password recovery');
      const { data: profiles, error: profileError } = await adminDb().from('students').select('institute_id').eq('auth_id', student.auth_id);
      if (profileError) throw dbError();
      if (new Set((profiles ?? []).map((profile) => profile.institute_id)).size !== 1) throw new AppError(409, 'SHARED_IDENTITY_RECOVERY_BLOCKED', 'Institute-assisted recovery is unavailable for a shared student identity');
      const token = randomBytes(32).toString('base64url');
      const expires = new Date(Date.now() + 3600_000).toISOString();
      const { error: updateError } = await adminDb().from('student_auth').update({ password_reset_token_hash: hash(token), password_reset_expires_at: expires }).eq('id', student.auth_id);
      if (updateError) throw dbError();
      await adminDb().from('student_auth_sessions').update({ revoked_at: new Date().toISOString() }).eq('auth_id', student.auth_id).is('revoked_at', null);
      await adminDb().from('student_auth_events').insert({ auth_id: student.auth_id, institute_id: instituteId, actor_member_id: actorMemberId, event_type: 'password_recovery_issued' });
      return { credential: token, expires_at: expires, single_use: true as const };
    },
  };
};

export type StudentPortalAccessService = ReturnType<typeof createStudentPortalAccessService>;
export const studentPortalAccessService = createStudentPortalAccessService();
