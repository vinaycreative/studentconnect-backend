import type { Channel } from '../settings/policy.js';

export type VariableDataType = 'string' | 'number' | 'currency' | 'date' | 'time';

export interface TemplateVariableSpec {
  id: string;
  type: VariableDataType;
  maxLength?: number;
  privacy: 'public' | 'recipient' | 'financial' | 'operational';
  channels: readonly Channel[];
  sampleValue: string | number;
}

const ALL_CHANNELS: readonly Channel[] = ['in_app', 'email', 'sms', 'whatsapp'];

export const TEMPLATE_VARIABLES: Record<string, TemplateVariableSpec> = {
  institute_name: { id: 'institute_name', type: 'string', maxLength: 120, privacy: 'public', channels: ALL_CHANNELS, sampleValue: 'Apex Academy' },
  student_name: { id: 'student_name', type: 'string', maxLength: 120, privacy: 'recipient', channels: ALL_CHANNELS, sampleValue: 'Aarav Sharma' },
  guardian_name: { id: 'guardian_name', type: 'string', maxLength: 120, privacy: 'recipient', channels: ALL_CHANNELS, sampleValue: 'Priya Sharma' },
  enquiry_name: { id: 'enquiry_name', type: 'string', maxLength: 120, privacy: 'recipient', channels: ALL_CHANNELS, sampleValue: 'Rohan Verma' },
  enquiry_source: { id: 'enquiry_source', type: 'string', maxLength: 64, privacy: 'operational', channels: ALL_CHANNELS, sampleValue: 'website' },
  followup_at: { id: 'followup_at', type: 'string', maxLength: 80, privacy: 'public', channels: ALL_CHANNELS, sampleValue: '2026-12-28 11:30 Asia/Kolkata' },
  course_name: { id: 'course_name', type: 'string', maxLength: 120, privacy: 'public', channels: ALL_CHANNELS, sampleValue: 'JEE Foundation' },
  batch_name: { id: 'batch_name', type: 'string', maxLength: 120, privacy: 'public', channels: ALL_CHANNELS, sampleValue: 'Morning Batch A' },
  subject_name: { id: 'subject_name', type: 'string', maxLength: 120, privacy: 'public', channels: ALL_CHANNELS, sampleValue: 'Physics' },
  payment_amount: { id: 'payment_amount', type: 'currency', privacy: 'financial', channels: ALL_CHANNELS, sampleValue: 15000 },
  payment_date: { id: 'payment_date', type: 'date', privacy: 'public', channels: ALL_CHANNELS, sampleValue: '2026-12-28' },
  refund_amount: { id: 'refund_amount', type: 'currency', privacy: 'financial', channels: ALL_CHANNELS, sampleValue: 2500 },
  outstanding_amount: { id: 'outstanding_amount', type: 'currency', privacy: 'financial', channels: ALL_CHANNELS, sampleValue: 7500 },
  due_date: { id: 'due_date', type: 'date', privacy: 'public', channels: ALL_CHANNELS, sampleValue: '2026-12-31' },
  due_at: { id: 'due_at', type: 'string', maxLength: 80, privacy: 'public', channels: ALL_CHANNELS, sampleValue: '2026-12-31 18:00 Asia/Kolkata' },
  follow_up_date: { id: 'follow_up_date', type: 'date', privacy: 'public', channels: ALL_CHANNELS, sampleValue: '2026-12-28' },
  receipt_number: { id: 'receipt_number', type: 'string', maxLength: 64, privacy: 'financial', channels: ALL_CHANNELS, sampleValue: 'RCP-2026-0042' },
  lecture_date: { id: 'lecture_date', type: 'date', privacy: 'public', channels: ALL_CHANNELS, sampleValue: '2026-12-27' },
  lecture_time: { id: 'lecture_time', type: 'time', privacy: 'public', channels: ALL_CHANNELS, sampleValue: '09:30' },
  holiday_name: { id: 'holiday_name', type: 'string', maxLength: 120, privacy: 'public', channels: ALL_CHANNELS, sampleValue: 'Republic Day' },
  holiday_start_date: { id: 'holiday_start_date', type: 'date', privacy: 'public', channels: ALL_CHANNELS, sampleValue: '2027-01-26' },
  holiday_end_date: { id: 'holiday_end_date', type: 'date', privacy: 'public', channels: ALL_CHANNELS, sampleValue: '2027-01-26' },
  material_title: { id: 'material_title', type: 'string', maxLength: 160, privacy: 'public', channels: ALL_CHANNELS, sampleValue: 'Electrostatics Notes' },
  assignment_title: { id: 'assignment_title', type: 'string', maxLength: 160, privacy: 'public', channels: ALL_CHANNELS, sampleValue: 'Practice Sheet 4' },
  exam_name: { id: 'exam_name', type: 'string', maxLength: 160, privacy: 'public', channels: ALL_CHANNELS, sampleValue: 'Unit Test 2' },
  exam_date: { id: 'exam_date', type: 'date', privacy: 'public', channels: ALL_CHANNELS, sampleValue: '2027-01-10' },
  reward_name: { id: 'reward_name', type: 'string', maxLength: 160, privacy: 'public', channels: ALL_CHANNELS, sampleValue: 'Gold Medal' },
  website_name: { id: 'website_name', type: 'string', maxLength: 120, privacy: 'public', channels: ALL_CHANNELS, sampleValue: 'Apex Academy Website' },
  credits_count: { id: 'credits_count', type: 'number', privacy: 'operational', channels: ALL_CHANNELS, sampleValue: 1000 },
  purchase_reference: { id: 'purchase_reference', type: 'string', maxLength: 80, privacy: 'financial', channels: ALL_CHANNELS, sampleValue: 'PUR-2026-0001' },
  announcement_title: { id: 'announcement_title', type: 'string', maxLength: 200, privacy: 'public', channels: ALL_CHANNELS, sampleValue: 'Annual Day Notice' },
  announcement_summary: { id: 'announcement_summary', type: 'string', maxLength: 500, privacy: 'public', channels: ALL_CHANNELS, sampleValue: 'Join us on Friday at 10 AM.' },
  plan_name: { id: 'plan_name', type: 'string', maxLength: 80, privacy: 'operational', channels: ALL_CHANNELS, sampleValue: 'Growth Plan' },
  start_date: { id: 'start_date', type: 'date', privacy: 'operational', channels: ALL_CHANNELS, sampleValue: '2026-12-28' },
  adjustment_direction: { id: 'adjustment_direction', type: 'string', maxLength: 16, privacy: 'financial', channels: ALL_CHANNELS, sampleValue: 'credit' },
  adjustment_amount: { id: 'adjustment_amount', type: 'currency', privacy: 'financial', channels: ALL_CHANNELS, sampleValue: 100 },
  adjustment_reference: { id: 'adjustment_reference', type: 'string', maxLength: 80, privacy: 'financial', channels: ALL_CHANNELS, sampleValue: 'ADJ-2026-001' },
  channel_name: { id: 'channel_name', type: 'string', maxLength: 16, privacy: 'operational', channels: ALL_CHANNELS, sampleValue: 'email' },
  balance_amount: { id: 'balance_amount', type: 'currency', privacy: 'financial', channels: ALL_CHANNELS, sampleValue: 250 },
  purchase_amount: { id: 'purchase_amount', type: 'currency', privacy: 'financial', channels: ALL_CHANNELS, sampleValue: 1000 },
  error_summary: { id: 'error_summary', type: 'string', maxLength: 160, privacy: 'operational', channels: ALL_CHANNELS, sampleValue: 'PROVIDER_TIMEOUT' },
};

export function getSampleVariables(variableNames: readonly string[]): Record<string, string | number> {
  const result: Record<string, string | number> = {};
  for (const name of variableNames) {
    const spec = TEMPLATE_VARIABLES[name];
    if (spec) result[name] = spec.sampleValue;
  }
  return result;
}
