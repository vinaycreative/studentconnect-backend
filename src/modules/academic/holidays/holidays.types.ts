export interface AcademicHoliday {
  id: string;
  institute_id: string;
  branch_id: string | null;
  name: string;
  description: string | null;
  start_date: string;
  end_date: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}
