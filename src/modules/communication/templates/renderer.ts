import { AppError } from '../../../middleware/error.middleware.js';
import { escapeHtml, renderStudentConnectEmail, sanitizeSingleLine } from '../../../shared/email-template.js';
import type { Channel } from '../settings/policy.js';
import { validateChannelContent } from './contracts.js';
import { TEMPLATE_VARIABLES, getSampleVariables } from './variables.js';

const PLACEHOLDER_REGEX = /\{\{\s*([^{}]+?)\s*\}\}/g;
const VALID_NAME_REGEX = /^[a-z][a-z0-9_]{1,63}$/;
const UNRESOLVED_REGEX = /\{\{|\}\}/;

export function extractPlaceholders(text: string): { names: string[]; invalid: string[] } {
  const names = new Set<string>();
  const invalid: string[] = [];
  for (const match of text.matchAll(PLACEHOLDER_REGEX)) {
    const raw = (match[1] ?? '').trim();
    if (!VALID_NAME_REGEX.test(raw)) invalid.push(raw);
    else names.add(raw);
  }
  const stripped = text.replace(PLACEHOLDER_REGEX, '');
  if (UNRESOLVED_REGEX.test(stripped)) invalid.push('malformed_brace');
  return { names: [...names], invalid };
}

function collectStrings(content: Record<string, unknown>, fields: readonly string[]): string[] {
  return fields.flatMap((key) => (typeof content[key] === 'string' ? [content[key]] : []));
}

/** Validates template content structure, allowed variables, mandatory variables, and placeholder syntax. */
export function validateTemplateContentAndVariables(input: {
  channel: Channel;
  subject?: string | null;
  content: Record<string, unknown>;
  allowedVariables: readonly string[];
  mandatoryVariables: readonly string[];
}) {
  const contentCheck = validateChannelContent(input.channel, input.content);
  if (!contentCheck.success) {
    return { ok: false as const, code: 'INVALID_TEMPLATE_CONTENT', message: 'Invalid channel-specific template content' };
  }
  const content = contentCheck.data as Record<string, unknown>;
  const strings = collectStrings(content, ['title', 'message', 'subject', 'text', 'html', 'preheader', 'heading', 'body', 'header', 'footer']);
  if (input.subject) strings.push(input.subject);

  const used = new Set<string>();
  for (const text of strings) {
    const { names, invalid } = extractPlaceholders(text);
    if (invalid.length > 0) {
      return { ok: false as const, code: 'INVALID_PLACEHOLDER', message: 'Template contains malformed variable placeholders' };
    }
    for (const name of names) used.add(name);
  }

  const allowedSet = new Set(input.allowedVariables);
  for (const name of used) {
    if (!TEMPLATE_VARIABLES[name]) {
      return { ok: false as const, code: 'UNKNOWN_VARIABLE', message: `Unsupported template variable '${name}'` };
    }
    if (!allowedSet.has(name)) {
      return { ok: false as const, code: 'DISALLOWED_VARIABLE', message: `Variable '${name}' is not permitted for this template` };
    }
    if (!TEMPLATE_VARIABLES[name].channels.includes(input.channel)) {
      return { ok: false as const, code: 'VARIABLE_CHANNEL_MISMATCH', message: `Variable '${name}' is not allowed for channel '${input.channel}'` };
    }
  }

  for (const req of input.mandatoryVariables) {
    if (!used.has(req)) {
      return { ok: false as const, code: 'MISSING_MANDATORY_VARIABLE', message: `Mandatory variable '${req}' must remain in template` };
    }
  }

  return { ok: true as const, data: content, usedVariables: [...used] };
}

function formatVariableValue(name: string, raw: string | number, timezone: string): string {
  const spec = TEMPLATE_VARIABLES[name];
  if (!spec) throw new AppError(400, 'UNKNOWN_VARIABLE', `Unknown variable '${name}'`);

  if (spec.type === 'currency') {
    const num = typeof raw === 'number' ? raw : Number(raw);
    if (!Number.isFinite(num)) throw new AppError(400, 'INVALID_VARIABLE_TYPE', `Variable '${name}' must be a numeric amount`);
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(num);
  }

  if (spec.type === 'number') {
    const num = typeof raw === 'number' ? raw : Number(raw);
    if (!Number.isFinite(num)) throw new AppError(400, 'INVALID_VARIABLE_TYPE', `Variable '${name}' must be a number`);
    return String(num);
  }

  if (spec.type === 'date') {
    const str = String(raw).trim();
    const date = /^\d{4}-\d{2}-\d{2}$/.test(str) ? new Date(`${str}T00:00:00Z`) : new Date(str);
    if (Number.isNaN(date.getTime())) throw new AppError(400, 'INVALID_VARIABLE_TYPE', `Variable '${name}' must be a valid date`);
    return new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: /^\d{4}-\d{2}-\d{2}$/.test(str) ? 'UTC' : timezone }).format(date);
  }

  if (spec.type === 'time') {
    const str = String(raw).trim();
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(str)) {
      throw new AppError(400, 'INVALID_VARIABLE_TYPE', `Variable '${name}' must be HH:MM time`);
    }
    return str;
  }

  const text = String(raw).trim();
  if (spec.maxLength && text.length > spec.maxLength) {
    throw new AppError(400, 'VARIABLE_TOO_LONG', `Variable '${name}' exceeds maximum length`);
  }
  return text;
}

function substitute(template: string, values: Map<string, string>, opts: { htmlEscape?: boolean; singleLine?: boolean } = {}): string {
  const rendered = template.replace(PLACEHOLDER_REGEX, (_full, rawName: string) => {
    const name = rawName.trim();
    const value = values.get(name);
    if (value === undefined) {
      throw new AppError(400, 'MISSING_VARIABLE_VALUE', `Missing required variable '${name}'`);
    }
    const clean = opts.singleLine ? sanitizeSingleLine(value) : value;
    return opts.htmlEscape ? escapeHtml(clean) : clean;
  });
  if (UNRESOLVED_REGEX.test(rendered)) {
    throw new AppError(400, 'UNRESOLVED_PLACEHOLDER', 'Rendered output contains unresolved placeholders');
  }
  return rendered;
}

/** Deterministic safe renderer; zero eval, zero network I/O, zero arbitrary DB access. */
export function renderTemplate(input: {
  channel: Channel;
  content: Record<string, unknown>;
  variableSchema: readonly string[];
  variables: Record<string, string | number>;
  timezone?: string;
}): Record<string, unknown> {
  const timezone = input.timezone || 'Asia/Kolkata';
  const formatted = new Map<string, string>();
  for (const name of input.variableSchema) {
    if (input.variables[name] !== undefined) {
      formatted.set(name, formatVariableValue(name, input.variables[name], timezone));
    }
  }

  if (input.channel === 'in_app') {
    const title = substitute(String(input.content.title ?? ''), formatted, { singleLine: true });
    const message = substitute(String(input.content.message ?? ''), formatted);
    return {
      title,
      message,
      ...(input.content.action_data ? { action_data: input.content.action_data } : {}),
    };
  }

  if (input.channel === 'email') {
    const subject = substitute(String(input.content.subject ?? ''), formatted, { singleLine: true });
    const text = substitute(String(input.content.text ?? ''), formatted);
    if (input.content.use_layout !== false && !input.content.html) {
      const heading = input.content.heading ? substitute(String(input.content.heading), formatted, { singleLine: true }) : subject;
      const preheader = input.content.preheader ? substitute(String(input.content.preheader), formatted, { singleLine: true }) : subject;
      return renderStudentConnectEmail({
        subject,
        preheader,
        heading,
        greetingText: '',
        introText: text,
        footerDisclaimer: 'This message was sent via StudentConnect.',
      }) as unknown as Record<string, unknown>;
    }
    const html = input.content.html
      ? substitute(String(input.content.html), formatted, { htmlEscape: true })
      : `<p>${escapeHtml(text).replace(/\n/g, '<br/>')}</p>`;
    return { subject, text, html };
  }

  if (input.channel === 'sms') {
    return { body: substitute(String(input.content.body ?? ''), formatted) };
  }

  const output: Record<string, unknown> = {
    category: input.content.category ?? 'utility',
    body: substitute(String(input.content.body ?? ''), formatted),
  };
  if (typeof input.content.header === 'string') output.header = substitute(input.content.header, formatted, { singleLine: true });
  if (typeof input.content.footer === 'string') output.footer = substitute(input.content.footer, formatted, { singleLine: true });
  if (Array.isArray(input.content.buttons)) output.buttons = input.content.buttons;
  return output;
}

export function previewTemplateContent(input: {
  channel: Channel;
  content: Record<string, unknown>;
  variableSchema: readonly string[];
  overrides?: Record<string, string | number>;
  timezone?: string;
}) {
  const merged = { ...getSampleVariables(input.variableSchema), ...(input.overrides ?? {}) };
  return {
    rendered: renderTemplate({
      channel: input.channel,
      content: input.content,
      variableSchema: input.variableSchema,
      variables: merged,
      timezone: input.timezone,
    }),
    variables_used: merged,
    informational_only: true,
  };
}
