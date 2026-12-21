export type StudentAcademicEnrollment = {
  id: string; course_id: string; branch_id: string; status: string; enrollment_code: string;
  admission_date: string; start_date: string | null; expected_end_date: string | null;
  completed_at: string | null; cancelled_at: string | null;
};

export type StudentBatchAssignment = {
  id: string; enrollment_id: string; batch_id: string; roll_number: string | null;
  start_date: string; end_date: string | null;
};

export const studentLocalDateAt = (instant: string, timezone: string): string => {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(instant));
  const part = (kind: Intl.DateTimeFormatPartTypes) => parts.find((value) => value.type === kind)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
};

export const studentAssignmentWindow = (assignment: StudentBatchAssignment, enrollment: StudentAcademicEnrollment, timezone: string) => {
  const completionDate = enrollment.completed_at ? studentLocalDateAt(enrollment.completed_at, timezone) : null;
  const cancellationDate = enrollment.cancelled_at ? studentLocalDateAt(enrollment.cancelled_at, timezone) : null;
  return {
    from: [assignment.start_date, enrollment.start_date ?? enrollment.admission_date].sort().at(-1)!,
    through: [assignment.end_date, enrollment.expected_end_date, completionDate, cancellationDate].filter((value): value is string => Boolean(value)).sort()[0] ?? null,
  };
};
