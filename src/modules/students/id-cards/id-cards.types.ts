export type StudentIdCardSource = 'studentconnect' | 'external';
export type StudentIdCardStatus = 'active' | 'revoked';

export interface StudentIdCard {
  id: string;
  institute_id: string;
  student_id: string;
  card_token: string | null;
  source: StudentIdCardSource;
  status: StudentIdCardStatus;
  issued_at: string;
  issued_by: string;
  revoked_at: string | null;
  revoked_by: string | null;
  revocation_reason: string | null;
}

export interface StudentIdCardReady {
  card: StudentIdCard;
  student: {
    id: string;
    name: string;
    student_code: string;
    photo_url: string | null;
  };
  institute: {
    id: string;
    name: string;
    email: string | null;
    phone: string | null;
    address: string | null;
    city: string | null;
    state: string | null;
    logo_url: string | null;
  };
}

export interface ResolvedStudentIdCard {
  student_id: string;
  student_code: string;
  name: string;
  photo_url: string | null;
}
