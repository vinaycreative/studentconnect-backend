export interface StudentInstituteContext {
  instituteId: string;
  studentId: string;
  studentCode: string;
  accessMode?: 'full' | 'read_only' | 'denied';
  restrictionReason?: 'INSTITUTE_SUBSCRIPTION_EXPIRED' | null;
}

declare global {
  namespace Express {
    interface Request {
      studentInstituteContext?: StudentInstituteContext;
    }
  }
}

export {};
