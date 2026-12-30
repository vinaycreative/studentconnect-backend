import nodemailer, { type SendMailOptions, type Transporter } from 'nodemailer';
import type Mail from 'nodemailer/lib/mailer/index.js';
import type SMTPTransport from 'nodemailer/lib/smtp-transport/index.js';
import { env } from '../config/env.js';
import { logger } from './logger.js';

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  pass?: string;
  from: string;
}

export interface SendEmailInput {
  to: string | string[];
  subject: string;
  html: string;
  text: string;
  from?: string;
  replyTo?: string;
  attachments?: Array<{ filename: string; content: string; content_type: string }>;
}

export interface SendEmailResult {
  messageId: string;
  accepted: string[];
  rejected: string[];
}

export interface EmailTransporter {
  sendMail(mailOptions: SendMailOptions): Promise<SMTPTransport.SentMessageInfo>;
  verify?(): Promise<true>;
  close?(): void;
}

export interface EmailService {
  sendMail(input: SendEmailInput): Promise<SendEmailResult>;
  verify(): Promise<boolean>;
  close(): void;
}

export interface CreateEmailServiceOptions {
  config?: Partial<SmtpConfig>;
  transporter?: EmailTransporter;
  defaultFrom?: string;
}

const stripHeaderControlChars = (value: string): string =>
  value.replace(/[\r\n]+/g, ' ').trim();

const normalizeAddresses = (entries: Array<string | Mail.Address> | undefined): string[] =>
  (entries ?? [])
    .map((entry) => (typeof entry === 'string' ? entry : entry.address))
    .filter((address): address is string => typeof address === 'string' && address.length > 0);

const sanitizeSmtpError = (
  error: unknown,
): { name: string; code?: string; responseCode?: number; command?: string } => {
  if (!error || typeof error !== 'object') {
    return { name: 'SmtpError' };
  }
  const record = error as {
    name?: unknown;
    code?: unknown;
    responseCode?: unknown;
    command?: unknown;
  };
  return {
    name: typeof record.name === 'string' ? record.name : 'SmtpError',
    ...(typeof record.code === 'string' ? { code: record.code } : {}),
    ...(typeof record.responseCode === 'number' ? { responseCode: record.responseCode } : {}),
    ...(typeof record.command === 'string' ? { command: record.command } : {}),
  };
};

export const resolveSmtpConfig = (overrides: Partial<SmtpConfig> = {}): SmtpConfig => {
  const host = (overrides.host ?? env.SMTP_HOST)?.trim();
  const port = overrides.port ?? env.SMTP_PORT;
  const secure = overrides.secure ?? env.SMTP_SECURE;
  const user = (overrides.user ?? env.SMTP_USER)?.trim() || undefined;
  const pass = (overrides.pass ?? env.SMTP_PASS)?.trim() || undefined;
  const from = stripHeaderControlChars(overrides.from ?? env.SMTP_FROM);

  if (!host) {
    throw new Error('SMTP_HOST must be configured to send emails');
  }
  if ((user && !pass) || (!user && pass)) {
    throw new Error('SMTP_USER and SMTP_PASS must both be configured when SMTP auth is used');
  }
  if (!from) {
    throw new Error('SMTP_FROM must be configured to send emails');
  }

  return { host, port, secure, user, pass, from };
};

const createNodemailerTransporter = (config: SmtpConfig): Transporter<SMTPTransport.SentMessageInfo> => {
  const transportOptions: SMTPTransport.Options = {
    host: config.host,
    port: config.port,
    secure: config.secure,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
    ...(config.user && config.pass
      ? {
          auth: {
            user: config.user,
            pass: config.pass,
          },
        }
      : {}),
  };

  return nodemailer.createTransport(transportOptions);
};

export const createSmtpEmailService = (options: CreateEmailServiceOptions = {}): EmailService => {
  let cachedTransporter: EmailTransporter | undefined = options.transporter;
  let cachedConfig: SmtpConfig | undefined;

  const ensureTransport = (): { transporter: EmailTransporter; from: string; host?: string; port?: number } => {
    if (options.transporter) {
      const from = stripHeaderControlChars(options.defaultFrom ?? options.config?.from ?? env.SMTP_FROM);
      return {
        transporter: options.transporter,
        from,
        host: options.config?.host,
        port: options.config?.port,
      };
    }

    if (!cachedTransporter || !cachedConfig) {
      cachedConfig = resolveSmtpConfig(options.config);
      cachedTransporter = createNodemailerTransporter(cachedConfig);
    }

    return {
      transporter: cachedTransporter,
      from: stripHeaderControlChars(options.defaultFrom ?? cachedConfig.from),
      host: cachedConfig.host,
      port: cachedConfig.port,
    };
  };

  const sendMail = async (input: SendEmailInput): Promise<SendEmailResult> => {
    const { transporter, from, host, port } = ensureTransport();

    try {
      const info = await transporter.sendMail({
        from: stripHeaderControlChars(input.from ?? from),
        to: input.to,
        ...(input.replyTo ? { replyTo: stripHeaderControlChars(input.replyTo) } : {}),
        subject: stripHeaderControlChars(input.subject),
        text: input.text,
        html: input.html,
        ...(input.attachments?.length ? { attachments: input.attachments.map((attachment) => ({
          filename: attachment.filename,
          content: Buffer.from(attachment.content, 'base64'),
          contentType: attachment.content_type,
        })) } : {}),
      });

      return {
        messageId: info.messageId,
        accepted: normalizeAddresses(info.accepted),
        rejected: normalizeAddresses(info.rejected),
      };
    } catch (error) {
      logger.error(
        {
          err: sanitizeSmtpError(error),
          ...(host ? { host } : {}),
          ...(port ? { port } : {}),
        },
        'SMTP email delivery failed',
      );
      throw new Error('Failed to send email via SMTP');
    }
  };

  const verify = async (): Promise<boolean> => {
    const { transporter } = ensureTransport();
    if (typeof transporter.verify !== 'function') return true;
    return transporter.verify();
  };

  const close = (): void => {
    if (cachedTransporter && typeof cachedTransporter.close === 'function') {
      cachedTransporter.close();
    }
    if (!options.transporter) {
      cachedTransporter = undefined;
      cachedConfig = undefined;
    }
  };

  return {
    sendMail,
    verify,
    close,
  };
};

export const emailService = createSmtpEmailService();
