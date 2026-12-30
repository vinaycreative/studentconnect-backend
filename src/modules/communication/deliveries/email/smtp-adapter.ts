import nodemailer, { type SendMailOptions } from 'nodemailer';
import type SMTPTransport from 'nodemailer/lib/smtp-transport/index.js';
import type { ProviderDeliveryAdapter, ProviderSendOutcome, ProviderSendRequest } from '../adapter.js';
import { assertSafeSmtpTarget, UnsafeSmtpTargetError, type DnsResolverFn } from './smtp-security.js';
import { resolveSmtpConfig, type EmailService } from '../../../../shared/email.service.js';

export interface SmtpTransportLike {
  sendMail(mailOptions: SendMailOptions): Promise<Pick<SMTPTransport.SentMessageInfo, 'messageId' | 'accepted' | 'rejected'>>;
  close?(): void;
}

export interface SmtpAdapterOptions {
  allowLocalTestHost?: boolean;
  dnsResolver?: DnsResolverFn;
  transportFactory?: (options: SMTPTransport.Options) => SmtpTransportLike;
  /** Explicit non-production override using the app's already-configured Nodemailer service. */
  localTest?: { instituteId: string; recipient: string; emailService: Pick<EmailService, 'sendMail'> };
}

const stripControlChars = (value: string) => value.replace(/[\r\n\0]+/g, ' ').trim();
const mailbox = (value: string) => (value.match(/<([^<>]+)>/)?.[1] ?? value).trim().toLowerCase();

/**
 * Institute-owned SMTP email adapter reusing existing 'nodemailer' dependency.
 * Strictly isolated from platform auth/invitation SMTP configuration in src/shared/email.service.ts.
 * Enforces TLS verification and live SSRF/DNS-rebinding protection at execution time.
 */
export class SmtpEmailAdapter implements ProviderDeliveryAdapter {
  readonly adapterId = 'smtp-email-v1';
  readonly supportedChannels = ['email'] as const;
  readonly isSimulated = false;
  readonly capabilities = {
    supportsIdempotencyKey: false,
    supportsDeliveryReceipts: false,
    supportsStatusLookup: false,
    supportsTemplates: false,
    supportsRetryAfter: false,
  };

  constructor(private readonly options: SmtpAdapterOptions = {}) {}

  async send(
    request: ProviderSendRequest,
    context?: { host: string; port: number; secure: boolean; requireTls?: boolean; fromAddress: string; fromName?: string; replyTo?: string },
  ): Promise<ProviderSendOutcome> {
    if (request.channel !== 'email' || request.provider !== 'smtp') {
      return { kind: 'config_failed', errorCode: 'PROVIDER_MISMATCH', errorMessage: 'SMTP adapter supports email/smtp only' };
    }
    if (!context?.host || !context.port || !context.fromAddress) {
      return { kind: 'config_failed', errorCode: 'SMTP_CONFIG_INCOMPLETE', errorMessage: 'SMTP host, port and sender address are required' };
    }

    const localTest = this.options.localTest;
    if (localTest) {
      const destination = request.destination.trim().toLowerCase();
      const recipient = localTest.recipient.trim().toLowerCase();
      let configuredSender = '';
      try { configuredSender = mailbox(resolveSmtpConfig().from); } catch { /* Missing local config fails the scope check. */ }
      if (process.env.NODE_ENV === 'production' || request.instituteId !== localTest.instituteId
        || destination !== recipient || !recipient
        || mailbox(context.fromAddress) !== configuredSender || !configuredSender) {
        return { kind: 'config_failed', errorCode: 'LOCAL_SMTP_TEST_SCOPE_REJECTED',
          errorMessage: 'Local SMTP test scope does not authorize this delivery' };
      }
      try {
        const result = await localTest.emailService.sendMail({
          to: destination,
          subject: stripControlChars(request.subject ?? 'Notification'),
          text: typeof request.content.text === 'string' ? request.content.text
            : typeof request.content.body === 'string' ? request.content.body : '',
          html: typeof request.content.html === 'string' ? request.content.html : '',
          from: context.fromName
            ? `${stripControlChars(context.fromName)} <${stripControlChars(context.fromAddress)}>`
            : stripControlChars(context.fromAddress),
          ...(context.replyTo ? { replyTo: stripControlChars(context.replyTo) } : {}),
          ...(request.attachments?.length ? { attachments: request.attachments } : {}),
        });
        const accepted = result.accepted.some((address) => address.trim().toLowerCase() === recipient);
        const rejected = result.rejected.some((address) => address.trim().toLowerCase() === recipient);
        if (accepted && !rejected) {
          return { kind: 'accepted', providerMessageId: result.messageId,
            safeMeta: { provider: 'smtp', local_test: true, accepted_count: 1 } };
        }
        if (rejected) return { kind: 'permanent_failed', errorCode: 'SMTP_RECIPIENT_REJECTED',
          errorMessage: 'SMTP server rejected the authorized test recipient',
          safeMeta: { provider: 'smtp', local_test: true, rejected_count: 1 } };
        return { kind: 'uncertain', errorCode: 'SMTP_ACCEPTANCE_UNKNOWN',
          errorMessage: 'SMTP transport did not confirm acceptance for the authorized test recipient',
          safeMeta: { provider: 'smtp', local_test: true } };
      } catch {
        return { kind: 'uncertain', errorCode: 'SMTP_TRANSPORT_OUTCOME_UNKNOWN',
          errorMessage: 'SMTP transport outcome is unknown; reservation must remain held',
          safeMeta: { provider: 'smtp', local_test: true } };
      }
    }

    const user = typeof request.credentials?.username === 'string' ? request.credentials.username.trim() : '';
    const pass = typeof request.credentials?.password === 'string' ? request.credentials.password : '';
    if (!user || !pass) {
      return { kind: 'config_failed', errorCode: 'SMTP_CREDENTIALS_MISSING', errorMessage: 'SMTP username and password are required' };
    }

    // Reject plaintext authentication over unencrypted transport.
    if (!context.secure && context.requireTls === false) {
      return { kind: 'config_failed', errorCode: 'SMTP_TLS_REQUIRED', errorMessage: 'Encrypted TLS transport is required for SMTP authentication' };
    }

    try {
      await assertSafeSmtpTarget(context.host, context.port, {
        allowLocalTestHost: this.options.allowLocalTestHost,
        resolver: this.options.dnsResolver,
      });
    } catch (err) {
      if (err instanceof UnsafeSmtpTargetError) {
        return { kind: 'config_failed', errorCode: err.code, errorMessage: err.message };
      }
      return { kind: 'config_failed', errorCode: 'SMTP_HOST_REJECTED', errorMessage: 'SMTP target validation failed' };
    }

    const timeoutMs = Math.min(Math.max(request.timeoutMs, 1000), 30_000);
    const transportOpts: SMTPTransport.Options = {
      host: context.host,
      port: context.port,
      secure: context.secure,
      requireTLS: !context.secure,
      tls: { rejectUnauthorized: true },
      connectionTimeout: timeoutMs,
      greetingTimeout: timeoutMs,
      socketTimeout: timeoutMs,
      auth: { user, pass },
    };

    const transport: SmtpTransportLike = this.options.transportFactory
      ? this.options.transportFactory(transportOpts)
      : nodemailer.createTransport(transportOpts);

    const fromHeader = context.fromName
      ? `${stripControlChars(context.fromName)} <${stripControlChars(context.fromAddress)}>`
      : stripControlChars(context.fromAddress);
    const text = typeof request.content.text === 'string' ? request.content.text
      : typeof request.content.body === 'string' ? request.content.body : '';
    const html = typeof request.content.html === 'string' ? request.content.html : undefined;

    try {
      const info = await transport.sendMail({
        from: fromHeader,
        to: request.destination,
        subject: stripControlChars(request.subject ?? 'Notification'),
        text,
        ...(html ? { html } : {}),
        ...(context.replyTo ? { replyTo: stripControlChars(context.replyTo) } : {}),
        ...(request.attachments?.length ? { attachments: request.attachments.map((attachment) => ({
          filename: attachment.filename,
          content: Buffer.from(attachment.content, 'base64'),
          contentType: attachment.content_type,
        })) } : {}),
      });

      const acceptedCount = Array.isArray(info.accepted) ? info.accepted.length : 0;
      const rejectedCount = Array.isArray(info.rejected) ? info.rejected.length : 0;

      if (acceptedCount === 0 && rejectedCount > 0) {
        return {
          kind: 'permanent_failed',
          errorCode: 'SMTP_RECIPIENT_REJECTED',
          errorMessage: 'SMTP server rejected recipient address',
          safeMeta: { accepted_count: 0, rejected_count: rejectedCount },
        };
      }

      // SMTP acceptance does NOT confirm recipient mailbox delivery.
      return {
        kind: 'accepted',
        providerMessageId: typeof info.messageId === 'string' && info.messageId ? info.messageId : `smtp_${request.deliveryId}`,
        safeMeta: {
          provider: 'smtp',
          accepted_count: acceptedCount,
          rejected_count: rejectedCount,
          correlation_id: request.correlationId,
        },
      };
    } catch (err) {
      const rec = (err && typeof err === 'object' ? err : {}) as { code?: unknown; responseCode?: unknown };
      const code = typeof rec.code === 'string' ? rec.code : '';
      const responseCode = typeof rec.responseCode === 'number' ? rec.responseCode : undefined;

      if (code === 'EAUTH' || responseCode === 535 || responseCode === 534) {
        return { kind: 'config_failed', errorCode: 'SMTP_AUTH_FAILED', errorMessage: 'SMTP authentication failed', safeMeta: { response_code: responseCode } };
      }
      if (code === 'ETIMEDOUT' || code === 'ESOCKET' || code === 'ECONNRESET') {
        return { kind: 'uncertain', errorCode: 'SMTP_TIMEOUT_UNKNOWN', errorMessage: 'SMTP connection timed out or dropped; acceptance unknown', safeMeta: { code } };
      }
      if (responseCode !== undefined && responseCode >= 400 && responseCode < 500) {
        return { kind: 'retryable_failed', errorCode: 'SMTP_TEMP_REJECTED', errorMessage: 'SMTP server temporarily rejected message', safeMeta: { response_code: responseCode } };
      }
      if (responseCode !== undefined && responseCode >= 500 && responseCode < 600) {
        return { kind: 'permanent_failed', errorCode: 'SMTP_PERMANENT_REJECTED', errorMessage: 'SMTP server permanently rejected message', safeMeta: { response_code: responseCode } };
      }
      return { kind: 'uncertain', errorCode: 'SMTP_UNKNOWN_ERROR', errorMessage: 'SMTP transport failed with unknown outcome' };
    } finally {
      transport.close?.();
    }
  }
}
