export interface AcademicMaterial {
  id: string; institute_id: string; subject_id: string | null; title: string;
  description: string | null; resource_type: 'document' | 'image' | 'external_link' | 'video_link';
  file_id: string | null; external_url: string | null; status: 'draft' | 'published' | 'archived';
  published_at: string | null; created_by: string; created_at: string; updated_at: string;
}
export interface AcademicMaterialTarget {
  id: string; institute_id: string; material_id: string; course_id: string | null; batch_id: string | null;
}
