export type ClassroomStatus = 'active' | 'inactive' | 'archived';

export type ClassroomSeatingType =
  | 'desks'
  | 'chairs'
  | 'benches'
  | 'lab_stations'
  | 'auditorium'
  | 'mixed';

export interface ClassroomAmenities {
  has_projector?: boolean;
  has_smart_board?: boolean;
  has_whiteboard?: boolean;
  has_ac?: boolean;
  has_audio_system?: boolean;
  has_wifi?: boolean;
  has_recording_setup?: boolean;
  is_wheelchair_accessible?: boolean;
  seating_type?: ClassroomSeatingType | null;
  equipment?: string[];
  notes?: string | null;
}

export interface ClassroomBranchSummary {
  id: string;
  code: string;
  name: string;
  status: 'active' | 'inactive' | 'archived';
}

export interface InstituteClassroom {
  id: string;
  institute_id: string;
  branch_id: string;
  code: string;
  name: string;
  capacity: number | null;
  description: string | null;
  amenities: ClassroomAmenities;
  status: ClassroomStatus;
  created_at: string;
  updated_at: string;
  branch: ClassroomBranchSummary;
}

export interface PaginatedInstituteClassrooms {
  classrooms: InstituteClassroom[];
  pagination: {
    total: number;
    limit: number;
    offset: number;
  };
}
