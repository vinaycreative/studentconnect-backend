import { describe, expect, it } from 'vitest';
import {
  extractPlaceholders,
  previewTemplateContent,
  renderTemplate,
  validateTemplateContentAndVariables,
} from '../src/modules/communication/templates/renderer.js';

describe('COM-BE-08 template validation and safe rendering', () => {
  it('validates placeholders, mandatory variables and rejects unknown/disallowed variables or unsafe HTML', () => {
    expect(extractPlaceholders('Hello {{student_name}} from {{institute_name}}')).toEqual({
      names: ['student_name', 'institute_name'],
      invalid: [],
    });
    expect(extractPlaceholders('Bad {{1+2}} or {{unclosed')).toMatchObject({ invalid: expect.arrayContaining(['1+2', 'malformed_brace']) });

    // Valid SMS
    expect(validateTemplateContentAndVariables({
      channel: 'sms',
      content: { body: 'Welcome {{student_name}} to {{course_name}}' },
      allowedVariables: ['student_name', 'course_name'],
      mandatoryVariables: ['student_name'],
    }).ok).toBe(true);

    // Missing mandatory variable rejected
    expect(validateTemplateContentAndVariables({
      channel: 'sms',
      content: { body: 'Welcome to {{course_name}}' },
      allowedVariables: ['student_name', 'course_name'],
      mandatoryVariables: ['student_name'],
    }).ok).toBe(false);

    // Unknown variable rejected
    expect(validateTemplateContentAndVariables({
      channel: 'sms',
      content: { body: 'Secret {{password_hash}}' },
      allowedVariables: ['student_name'],
      mandatoryVariables: [],
    }).ok).toBe(false);

    // Unsafe HTML rejected
    expect(validateTemplateContentAndVariables({
      channel: 'email',
      content: { subject: 'Hi', text: 'Hi', html: '<script>alert(1)</script><p>{{student_name}}</p>' },
      allowedVariables: ['student_name'],
      mandatoryVariables: [],
    }).ok).toBe(false);

    // Email header injection rejected
    expect(validateTemplateContentAndVariables({
      channel: 'email',
      content: { subject: 'Hi\r\nBcc: evil@attacker.test', text: 'Hi' },
      allowedVariables: [],
      mandatoryVariables: [],
    }).ok).toBe(false);
  });

  it('renders variables safely with HTML escaping, currency, and date formatting', () => {
    const email = renderTemplate({
      channel: 'email',
      content: { subject: 'Payment received', text: 'Hi {{student_name}}, paid {{payment_amount}} on {{due_date}}.', html: '<p>{{student_name}}</p>' },
      variableSchema: ['student_name', 'payment_amount', 'due_date'],
      variables: { student_name: '<img src=x onerror=alert(1)>', payment_amount: 15000, due_date: '2026-12-31' },
      timezone: 'Asia/Kolkata',
    });
    expect(email.html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(email.html).not.toContain('<img');
    expect(String(email.text)).toContain('15,000');

    // Missing required variable throws
    expect(() => renderTemplate({
      channel: 'sms',
      content: { body: 'Hi {{student_name}}' },
      variableSchema: ['student_name'],
      variables: {},
    })).toThrow(/MISSING_VARIABLE_VALUE|Missing required variable/i);

    // Preview fills synthetic defaults cleanly without side effects
    const preview = previewTemplateContent({
      channel: 'whatsapp',
      content: { category: 'utility', body: 'Hello {{student_name}}, fee {{outstanding_amount}} due {{due_date}}.' },
      variableSchema: ['student_name', 'outstanding_amount', 'due_date'],
    });
    expect(preview.informational_only).toBe(true);
    expect(String(preview.rendered.body)).toContain('Aarav Sharma');
    expect(String(preview.rendered.body)).not.toContain('{{');
  });

  it('supports COM-BE-33 canonical variables across validation and preview rendering', () => {
    const vars = [
      'due_at', 'reward_name', 'website_name', 'subject_name', 'followup_at',
      'holiday_start_date', 'holiday_end_date', 'payment_date', 'refund_amount',
      'enquiry_source', 'credits_count', 'purchase_reference',
    ];
    const check = validateTemplateContentAndVariables({
      channel: 'in_app',
      content: {
        title: '{{reward_name}} — {{subject_name}}',
        message: 'Site {{website_name}}, source {{enquiry_source}}, due {{due_at}}, followup {{followup_at}}, holiday {{holiday_start_date}} to {{holiday_end_date}}, paid {{payment_date}}, refund {{refund_amount}}, credits {{credits_count}}, ref {{purchase_reference}}.',
      },
      allowedVariables: vars,
      mandatoryVariables: ['reward_name'],
    });
    expect(check.ok).toBe(true);
    const preview = previewTemplateContent({
      channel: 'in_app',
      content: {
        title: '{{reward_name}}',
        message: 'Holiday {{holiday_start_date}} to {{holiday_end_date}}, refund {{refund_amount}}, ref {{purchase_reference}}.',
      },
      variableSchema: ['reward_name', 'holiday_start_date', 'holiday_end_date', 'refund_amount', 'purchase_reference'],
    });
    expect(String(preview.rendered.title)).toBe('Gold Medal');
    expect(String(preview.rendered.message)).not.toContain('{{');
  });
});
