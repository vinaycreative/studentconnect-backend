export type EnquiryStatus = 'new' | 'contacted' | 'interested' | 'follow_up' | 'converted' | 'lost';
export type EnquirySource = 'walk_in' | 'website' | 'phone' | 'referral' | 'social_media' | 'other';
export type FollowupStatus = 'pending' | 'completed' | 'cancelled';
export type InteractionType = 'call' | 'meeting' | 'email' | 'message' | 'note' | 'other';

export interface StudentEnquiry {
  id: string; institute_id: string; branch_id: string | null; student_id: string | null; enquiry_code: string; student_name: string;
  email: string | null; phone: string | null; guardian_name: string | null; guardian_phone: string | null; source: EnquirySource;
  source_details: Record<string, unknown>; assigned_member_id: string | null; message: string | null; status: EnquiryStatus; lost_reason: string | null;
  converted_at: string | null; created_by: string | null; created_at: string; updated_at: string; course_ids: string[]; website_attribution: Record<string,unknown>|null;
}
export interface StudentEnquiryFollowup { id: string; institute_id: string; enquiry_id: string; member_id: string; interaction_type: InteractionType; notes: string | null; outcome: string | null; followup_at: string | null; completed_at: string | null; status: FollowupStatus; created_at: string; updated_at: string; }
export interface PaginatedEnquiries { enquiries: StudentEnquiry[]; pagination: { total: number; limit: number; offset: number } }

export interface PublicEnquirySubmission {
  enquiry_code: string;
  institute_name: string;
  institute_slug: string;
  status: EnquiryStatus;
  submitted_at: string;
}

export interface PublicEnquirySubmissionResult {
  enquiry: PublicEnquirySubmission;
  replayed: boolean;
}
