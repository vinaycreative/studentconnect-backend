import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildInstituteActivationEmail,
  buildInstituteVerificationEmail,
  createAuthService,
  createSmtpSendActivation,
  createSmtpSendVerify,
} from '../src/modules/auth/institute/index.js';
import {
  buildPlatformOnboardingEmail,
  createSmtpSendOnboarding,
} from '../src/modules/auth/platform/index.js';
import {
  buildMemberInvitationEmail,
  createSmtpSendMemberInvitation,
} from '../src/modules/institutes/members/index.js';
import {
  createSmtpEmailService,
  type EmailTransporter,
  resolveSmtpConfig,
} from '../src/shared/email.service.js';
import { logger } from '../src/shared/logger.js';

describe('institute activation email unit tests', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('resolveSmtpConfig', () => {
    it('requires SMTP_HOST and paired credentials when auth is enabled', () => {
      expect(() => resolveSmtpConfig({ host: '' })).toThrow('SMTP_HOST must be configured');
      expect(() =>
        resolveSmtpConfig({ host: '127.0.0.1', port: 54325, user: 'user@example.com', pass: '' }),
      ).toThrow('SMTP_USER and SMTP_PASS must both be configured');
      expect(() =>
        resolveSmtpConfig({ host: '127.0.0.1', port: 54325, user: '', pass: 'secret-pass' }),
      ).toThrow('SMTP_USER and SMTP_PASS must both be configured');
    });

    it('resolves unauthenticated local SMTP and authenticated SMTP cleanly', () => {
      expect(
        resolveSmtpConfig({
          host: '127.0.0.1',
          port: 54325,
          secure: false,
          user: '',
          pass: '',
          from: 'StudentConnect <no-reply@studentconnect.local>',
        }),
      ).toEqual({
        host: '127.0.0.1',
        port: 54325,
        secure: false,
        user: undefined,
        pass: undefined,
        from: 'StudentConnect <no-reply@studentconnect.local>',
      });

      expect(
        resolveSmtpConfig({
          host: 'smtp.example.com',
          port: 465,
          secure: true,
          user: 'mailer@example.com',
          pass: 'app-password',
          from: 'StudentConnect <no-reply@example.com>',
        }),
      ).toEqual({
        host: 'smtp.example.com',
        port: 465,
        secure: true,
        user: 'mailer@example.com',
        pass: 'app-password',
        from: 'StudentConnect <no-reply@example.com>',
      });
    });
  });

  describe('createSmtpEmailService', () => {
    it('sends email with sanitized headers through injected transporter', async () => {
      const sendMail = vi.fn<EmailTransporter['sendMail']>().mockResolvedValue({
        messageId: '<msg-123@studentconnect.local>',
        envelope: { from: 'no-reply@studentconnect.local', to: ['owner@example.com'] },
        accepted: ['owner@example.com'],
        rejected: [],
        pending: [],
        response: '250 OK',
        envelopeTime: 10,
        messageTime: 10,
        messageSize: 100,
      });

      const service = createSmtpEmailService({
        transporter: { sendMail },
        defaultFrom: 'StudentConnect <no-reply@studentconnect.local>',
      });

      const result = await service.sendMail({
        to: 'owner@example.com',
        subject: 'Activate\r\nBcc: attacker@evil.test',
        html: '<p>Hello</p>',
        text: 'Hello',
        replyTo: 'support@studentconnect.local\nX-Injected: 1',
      });

      expect(result).toEqual({
        messageId: '<msg-123@studentconnect.local>',
        accepted: ['owner@example.com'],
        rejected: [],
      });
      expect(sendMail).toHaveBeenCalledWith({
        from: 'StudentConnect <no-reply@studentconnect.local>',
        to: 'owner@example.com',
        replyTo: 'support@studentconnect.local X-Injected: 1',
        subject: 'Activate Bcc: attacker@evil.test',
        text: 'Hello',
        html: '<p>Hello</p>',
      });
    });

    it('sanitizes SMTP errors and never logs credentials or message content', async () => {
      const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
      const sendMail = vi.fn<EmailTransporter['sendMail']>().mockRejectedValue(
        Object.assign(new Error('535 Authentication failed for secret-smtp-pass'), {
          code: 'EAUTH',
          responseCode: 535,
          command: 'AUTH PLAIN',
        }),
      );

      const service = createSmtpEmailService({
        transporter: { sendMail },
        config: { host: 'smtp.example.com', port: 587 },
      });

      await expect(
        service.sendMail({
          to: 'owner@example.com',
          subject: 'Test',
          html: '<a href="http://localhost:3000/activate?token=sc_act_secret">Activate</a>',
          text: 'sc_act_secret',
        }),
      ).rejects.toThrow('Failed to send email via SMTP');

      expect(errorSpy).toHaveBeenCalledTimes(1);
      const serializedLog = JSON.stringify(errorSpy.mock.calls[0]);
      expect(serializedLog).not.toContain('secret-smtp-pass');
      expect(serializedLog).not.toContain('sc_act_secret');
      expect(serializedLog).toContain('EAUTH');
    });
  });

  describe('buildInstituteActivationEmail', () => {
    it('renders responsive HTML and plain-text templates for registration and resend', () => {
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      const initial = buildInstituteActivationEmail({
        authId: 'auth-1',
        email: 'owner@example.com',
        token: 'sc_act_123456',
        activationUrl: 'http://localhost:3000/activate?token=sc_act_123456',
        expiresAt,
        recipientName: 'Aarav',
        instituteName: 'Apex Coaching',
      });

      expect(initial.subject).toBe('Activate your StudentConnect account for Apex Coaching');
      expect(initial.html).toContain('@media only screen and (max-width: 600px)');
      expect(initial.html).toContain('Hi Aarav,');
      expect(initial.html).toContain('Apex Coaching');
      expect(initial.html).toContain('http://localhost:3000/activate?token=sc_act_123456');
      expect(initial.text).toContain('Hi Aarav,');
      expect(initial.text).toContain('http://localhost:3000/activate?token=sc_act_123456');

      const resend = buildInstituteActivationEmail({
        authId: 'auth-1',
        email: 'owner@example.com',
        token: 'sc_act_654321',
        activationUrl: 'http://localhost:3000/activate?token=sc_act_654321',
        expiresAt,
      });

      expect(resend.subject).toBe('Activate your StudentConnect account');
      expect(resend.html).toContain('Hello,');
      expect(resend.html).toContain('http://localhost:3000/activate?token=sc_act_654321');
      expect(resend.text).toContain('Hello,');
    });

    it('escapes HTML payloads and rejects non-HTTP activation URLs', () => {
      const rendered = buildInstituteActivationEmail({
        authId: 'auth-1',
        email: 'owner@example.com',
        token: 'sc_act_token',
        activationUrl: 'https://app.studentconnect.test/activate?token=sc_act_token',
        expiresAt: new Date(Date.now() + 3600_000).toISOString(),
        recipientName: '<script>alert(1)</script>',
        instituteName: 'A & B <Academy>\r\nInjected: yes',
      });

      expect(rendered.subject).toBe('Activate your StudentConnect account for A & B <Academy> Injected: yes');
      expect(rendered.html).not.toContain('<script>');
      expect(rendered.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
      expect(rendered.html).toContain('A &amp; B &lt;Academy&gt;');

      expect(() =>
        buildInstituteActivationEmail({
          authId: 'auth-1',
          email: 'owner@example.com',
          token: 'sc_act_token',
          activationUrl: 'javascript:alert(1)',
          expiresAt: new Date(Date.now() + 3600_000).toISOString(),
        }),
      ).toThrow('Activation URL must use HTTP or HTTPS');
    });
  });

  describe('createSmtpSendActivation', () => {
    it('delivers rendered email via EmailService and never logs tokens or URLs', async () => {
      const infoSpy = vi.spyOn(logger, 'info').mockImplementation(() => undefined);
      const sendMail = vi.fn(async () => ({
        messageId: '<msg-act-1@studentconnect.local>',
        accepted: ['owner@example.com'],
        rejected: [],
      }));

      const hook = createSmtpSendActivation({
        sendMail,
        verify: async () => true,
        close: () => undefined,
      });

      const auth = createAuthService({
        emailService: {
          sendMail,
          verify: async () => true,
          close: () => undefined,
        },
      });
      expect(auth).toBeDefined();

      const rawToken = 'sc_act_sensitive_raw_token_value';
      const activationUrl = `http://localhost:3000/activate?token=${rawToken}`;
      await hook({
        authId: '01950000-0000-7000-8000-000000000001',
        email: 'owner@example.com',
        token: rawToken,
        activationUrl,
        expiresAt: '2026-12-08T12:00:00.000Z',
        recipientName: 'Aarav',
        instituteName: 'Apex Coaching',
      });

      expect(sendMail).toHaveBeenCalledTimes(1);
      expect(infoSpy).toHaveBeenCalledWith(
        {
          authId: '01950000-0000-7000-8000-000000000001',
          expiresAt: '2026-12-08T12:00:00.000Z',
          messageId: '<msg-act-1@studentconnect.local>',
        },
        'Institute activation email sent',
      );
      const loggedPayload = JSON.stringify(infoSpy.mock.calls);
      expect(loggedPayload).not.toContain(rawToken);
      expect(loggedPayload).not.toContain(activationUrl);
    });
  });

  describe('all remaining email hooks (verification, member invitation, platform onboarding)', () => {
    it('sends email verification via Nodemailer for email type and skips SMTP for phone type', async () => {
      const infoSpy = vi.spyOn(logger, 'info').mockImplementation(() => undefined);
      const sendMail = vi.fn(async () => ({
        messageId: '<msg-verify-1@studentconnect.local>',
        accepted: ['secondary@example.com'],
        rejected: [],
      }));
      const hook = createSmtpSendVerify({
        sendMail,
        verify: async () => true,
        close: () => undefined,
      });

      const emailNotice = {
        authId: 'auth-1',
        type: 'email' as const,
        identifier: 'secondary@example.com',
        token: 'jwt-verify-secret-token',
        expiresAt: new Date(Date.now() + 900_000).toISOString(),
      };
      const rendered = buildInstituteVerificationEmail(emailNotice);
      expect(rendered.subject).toBe('Verify your StudentConnect email address');
      expect(rendered.html).toContain('secondary@example.com');
      expect(rendered.html).toContain('jwt-verify-secret-token');

      await hook(emailNotice);
      expect(sendMail).toHaveBeenCalledTimes(1);

      await hook({
        authId: 'auth-1',
        type: 'phone',
        identifier: '+919876543210',
        token: 'phone-verify-secret-token',
        expiresAt: new Date(Date.now() + 900_000).toISOString(),
      });
      expect(sendMail).toHaveBeenCalledTimes(1);

      const loggedPayload = JSON.stringify(infoSpy.mock.calls);
      expect(loggedPayload).not.toContain('jwt-verify-secret-token');
      expect(loggedPayload).not.toContain('phone-verify-secret-token');
    });

    it('sends member invitation email via Nodemailer without logging invitation token or URL', async () => {
      const infoSpy = vi.spyOn(logger, 'info').mockImplementation(() => undefined);
      const sendMail = vi.fn(async () => ({
        messageId: '<msg-inv-1@studentconnect.local>',
        accepted: ['staff@example.com'],
        rejected: [],
      }));
      const hook = createSmtpSendMemberInvitation({
        sendMail,
        verify: async () => true,
        close: () => undefined,
      });

      const notice = {
        invitationId: 'inv-1',
        instituteId: 'inst-1',
        instituteName: 'Apex <Academy>',
        memberId: 'mem-1',
        email: 'staff@example.com',
        token: 'sc_inv_secret_token',
        invitationUrl: 'http://localhost:3000/activate?token=sc_inv_secret_token',
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        accountExists: false,
      };
      const rendered = buildMemberInvitationEmail(notice);
      expect(rendered.subject).toBe("You're invited to join Apex <Academy> on StudentConnect");
      expect(rendered.html).toContain('Apex &lt;Academy&gt;');
      expect(rendered.html).toContain(notice.invitationUrl);

      await hook(notice);
      expect(sendMail).toHaveBeenCalledTimes(1);
      const loggedPayload = JSON.stringify(infoSpy.mock.calls);
      expect(loggedPayload).not.toContain('sc_inv_secret_token');
      expect(loggedPayload).not.toContain(notice.invitationUrl);
    });

    it('sends platform onboarding email via Nodemailer without logging onboarding token', async () => {
      const infoSpy = vi.spyOn(logger, 'info').mockImplementation(() => undefined);
      const sendMail = vi.fn(async () => ({
        messageId: '<msg-plat-1@studentconnect.local>',
        accepted: ['operator@studentconnect.test'],
        rejected: [],
      }));
      const hook = createSmtpSendOnboarding({
        sendMail,
        verify: async () => true,
        close: () => undefined,
      });

      const notice = {
        authId: 'plat-1',
        email: 'operator@studentconnect.test',
        token: 'sc_ponb_secret_token',
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      };
      const rendered = buildPlatformOnboardingEmail(notice);
      expect(rendered.subject).toBe('Complete your StudentConnect platform onboarding');
      expect(rendered.html).toContain('sc_ponb_secret_token');

      await hook(notice);
      expect(sendMail).toHaveBeenCalledTimes(1);
      const loggedPayload = JSON.stringify(infoSpy.mock.calls);
      expect(loggedPayload).not.toContain('sc_ponb_secret_token');
    });
  });
});
