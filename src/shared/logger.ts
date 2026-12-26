import { Writable } from 'node:stream';
import pino from 'pino';
import { env } from '../config/env.js';

const levelNames: Record<number, string> = {
  10: 'TRACE',
  20: 'DEBUG',
  30: 'INFO',
  40: 'WARN',
  50: 'ERROR',
  60: 'FATAL',
};

function prettyLine(record: Record<string, unknown>): string {
  const timestamp = typeof record.time === 'number' ? new Date(record.time).toISOString() : '';
  const level = levelNames[typeof record.level === 'number' ? record.level : 30] ?? 'INFO';
  const message = typeof record.msg === 'string' ? record.msg : '';
  const requestId = typeof record.requestId === 'string' ? ` [requestId=${record.requestId}]` : '';
  const request =
    typeof record.method === 'string' && typeof record.path === 'string'
      ? ` ${record.method} ${record.path}${typeof record.statusCode === 'number' ? ` ${record.statusCode}` : ''}${typeof record.durationMs === 'number' ? ` ${record.durationMs}ms` : ''}`
      : '';
  const error = record.err && typeof record.err === 'object' ? (record.err as { stack?: unknown; message?: unknown }) : undefined;
  const errorText = error?.stack ?? error?.message;

  return `${timestamp} ${level} ${message}${request}${requestId}${errorText ? `\n${String(errorText)}` : ''}\n`;
}

const prettyDestination = new Writable({
  write(chunk, _encoding, callback) {
    try {
      process.stdout.write(prettyLine(JSON.parse(String(chunk))));
    } catch {
      process.stdout.write(String(chunk));
    }
    callback();
  },
});

export const logger = pino(
  {
    level: env.LOG_LEVEL,
    redact: [
      'req.headers.authorization',
      'authorization',
      'token',
      'password',
      'secret',
      'pass',
      'smtpPass',
      'auth.pass',
      'auth.user',
      'activationUrl',
      'credentials',
      'credential_envelope',
      'encryption_key',
      'api_key',
      'apiKey',
      'access_token',
      'accessToken',
      'auth_key',
      'authKey',
      'secret_access_key',
      'secretAccessKey',
      'ciphertext',
      'COMMUNICATION_CREDENTIAL_ENCRYPTION_KEY',
      'COMMUNICATION_CREDENTIAL_PREVIOUS_KEYS',
    ],
  },
  env.NODE_ENV === 'development' ? prettyDestination : undefined,
);
