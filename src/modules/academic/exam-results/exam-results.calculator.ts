export type ExamAttendanceStatus = 'pending' | 'present' | 'absent' | 'excused';
export type PaperResultOutcome = 'incomplete' | 'passed' | 'failed' | 'excused' | 'scored';
export type OverallExamResultStatus = 'incomplete' | 'passed' | 'failed' | 'excused';

export interface PaperCalculationInput {
  exam_subject_id: string;
  subject_id: string | null;
  title: string;
  max_marks: number | string;
  passing_marks: number | string | null;
  sort_order: number;
  result_id: string;
  attendance_status: ExamAttendanceStatus;
  marks_obtained: number | string | null;
  remarks: string | null;
  entered_by: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
}

export interface EvaluatedPaperResult extends Omit<PaperCalculationInput, 'max_marks' | 'passing_marks' | 'marks_obtained'> {
  max_marks: number;
  passing_marks: number | null;
  marks_obtained: number | null;
  effective_obtained_marks: number | null;
  counted_in_totals: boolean;
  outcome: PaperResultOutcome;
}

export interface EvaluatedEnrollmentResult {
  total_papers: number;
  resolved_papers: number;
  pending_papers: number;
  ungraded_present_papers: number;
  absent_papers: number;
  excused_papers: number;
  total_max_marks: number | null;
  total_obtained_marks: number | null;
  percentage: number | null;
  result_status: OverallExamResultStatus;
  papers: EvaluatedPaperResult[];
}

export const toHundredths = (value: number | string): number => {
  const num = Number(value);
  if (!Number.isFinite(num)) {
    throw new Error(`Invalid numeric marks value: ${String(value)}`);
  }
  return Math.round((num + Number.EPSILON) * 100);
};

export const fromHundredths = (hundredths: number): number => Number((hundredths / 100).toFixed(2));

/**
 * Exact half-up rounding to 2 decimal places using integer arithmetic.
 * Returns null when denominator is zero or negative.
 */
export const roundHalfUpPercentage = (
  obtainedHundredths: number,
  maxHundredths: number,
): number | null => {
  if (maxHundredths <= 0) return null;
  const scaled = Math.floor((obtainedHundredths * 10000 + Math.floor(maxHundredths / 2)) / maxHundredths);
  return Number((scaled / 100).toFixed(2));
};

export const evaluatePaperResult = (input: PaperCalculationInput): EvaluatedPaperResult => {
  const maxHundredths = toHundredths(input.max_marks);
  const passingHundredths = input.passing_marks === null ? null : toHundredths(input.passing_marks);
  const marksHundredths = input.marks_obtained === null ? null : toHundredths(input.marks_obtained);

  let outcome: PaperResultOutcome;
  let countedInTotals = false;
  let effectiveObtainedMarks: number | null = null;

  if (input.attendance_status === 'pending') {
    outcome = 'incomplete';
  } else if (input.attendance_status === 'excused') {
    outcome = 'excused';
  } else if (input.attendance_status === 'absent') {
    outcome = 'failed';
    countedInTotals = true;
    effectiveObtainedMarks = 0;
  } else if (marksHundredths === null) {
    // present with null marks = attended but not yet graded
    outcome = 'incomplete';
  } else {
    countedInTotals = true;
    effectiveObtainedMarks = fromHundredths(marksHundredths);
    if (passingHundredths !== null) {
      outcome = marksHundredths >= passingHundredths ? 'passed' : 'failed';
    } else {
      outcome = 'scored';
    }
  }

  return {
    exam_subject_id: input.exam_subject_id,
    subject_id: input.subject_id,
    title: input.title,
    max_marks: fromHundredths(maxHundredths),
    passing_marks: passingHundredths === null ? null : fromHundredths(passingHundredths),
    sort_order: input.sort_order,
    result_id: input.result_id,
    attendance_status: input.attendance_status,
    marks_obtained: marksHundredths === null ? null : fromHundredths(marksHundredths),
    remarks: input.remarks,
    entered_by: input.entered_by,
    reviewed_by: input.reviewed_by,
    reviewed_at: input.reviewed_at,
    effective_obtained_marks: effectiveObtainedMarks,
    counted_in_totals: countedInTotals,
    outcome,
  };
};

/**
 * Authoritative BE-12 calculation rules (DEC-2026-042):
 * - Pending or ungraded present paper => overall result is incomplete (no final total/percentage).
 * - Absent counts as 0 out of max_marks and fails the paper & overall exam.
 * - Excused is excluded from total_max_marks, total_obtained_marks, and percentage denominator.
 * - Student must pass every paper that defines passing_marks; no letter grades are computed.
 */
export const evaluateEnrollmentResult = (
  inputs: PaperCalculationInput[],
): EvaluatedEnrollmentResult => {
  const papers = inputs
    .map(evaluatePaperResult)
    .sort((a, b) => a.sort_order - b.sort_order || a.exam_subject_id.localeCompare(b.exam_subject_id));

  let pendingPapers = 0;
  let ungradedPresentPapers = 0;
  let absentPapers = 0;
  let excusedPapers = 0;
  let anyFailed = false;
  let totalMaxHundredths = 0;
  let totalObtainedHundredths = 0;

  for (const paper of papers) {
    if (paper.attendance_status === 'pending') {
      pendingPapers += 1;
    } else if (paper.attendance_status === 'present' && paper.marks_obtained === null) {
      ungradedPresentPapers += 1;
    } else if (paper.attendance_status === 'absent') {
      absentPapers += 1;
    } else if (paper.attendance_status === 'excused') {
      excusedPapers += 1;
    }

    if (paper.outcome === 'failed') {
      anyFailed = true;
    }
    if (paper.counted_in_totals && paper.effective_obtained_marks !== null) {
      totalMaxHundredths += toHundredths(paper.max_marks);
      totalObtainedHundredths += toHundredths(paper.effective_obtained_marks);
    }
  }

  const totalPapers = papers.length;
  const resolvedPapers = totalPapers - pendingPapers - ungradedPresentPapers;

  if (totalPapers === 0 || pendingPapers > 0 || ungradedPresentPapers > 0) {
    return {
      total_papers: totalPapers,
      resolved_papers: resolvedPapers,
      pending_papers: pendingPapers,
      ungraded_present_papers: ungradedPresentPapers,
      absent_papers: absentPapers,
      excused_papers: excusedPapers,
      total_max_marks: null,
      total_obtained_marks: null,
      percentage: null,
      result_status: 'incomplete',
      papers,
    };
  }

  if (totalMaxHundredths === 0) {
    return {
      total_papers: totalPapers,
      resolved_papers: resolvedPapers,
      pending_papers: 0,
      ungraded_present_papers: 0,
      absent_papers: 0,
      excused_papers: excusedPapers,
      total_max_marks: 0,
      total_obtained_marks: 0,
      percentage: null,
      result_status: 'excused',
      papers,
    };
  }

  return {
    total_papers: totalPapers,
    resolved_papers: resolvedPapers,
    pending_papers: 0,
    ungraded_present_papers: 0,
    absent_papers: absentPapers,
    excused_papers: excusedPapers,
    total_max_marks: fromHundredths(totalMaxHundredths),
    total_obtained_marks: fromHundredths(totalObtainedHundredths),
    percentage: roundHalfUpPercentage(totalObtainedHundredths, totalMaxHundredths),
    result_status: anyFailed ? 'failed' : 'passed',
    papers,
  };
};
