export type TimetableStatus = 'active' | 'inactive' | 'archived';
export type LectureStatus = 'scheduled' | 'in_progress' | 'completed' | 'cancelled';

export interface AcademicTimetable {
  id: string;
  institute_id: string;
  batch_id: string;
  professor_id: string;
  subject_id: string | null;
  classroom_id: string | null;
  day_of_week: number;
  start_time: string;
  end_time: string;
  effective_from: string;
  effective_until: string | null;
  status: TimetableStatus;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface AcademicLecture {
  id: string;
  institute_id: string;
  timetable_id: string | null;
  batch_id: string;
  professor_id: string;
  subject_id: string | null;
  classroom_id: string | null;
  title: string | null;
  starts_at: string;
  ends_at: string;
  original_starts_at: string | null;
  original_local_date: string | null;
  topic: string | null;
  notes: string | null;
  status: LectureStatus;
  cancellation_reason: string | null;
  created_at: string;
  updated_at: string;
}

export interface SkippedLectureOccurrence {
  local_date: string;
  reason: 'nonexistent_local_time';
}

export interface GenerateLecturesResult {
  lectures: AcademicLecture[];
  skipped_occurrences: SkippedLectureOccurrence[];
}
