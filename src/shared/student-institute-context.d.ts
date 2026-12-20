export interface StudentInstituteContext {
  instituteId: string;
  studentId: string;
  studentCode: string;
}

declare global {
  namespace Express {
    interface Request {
      studentInstituteContext?: StudentInstituteContext;
    }
  }
}

export {};
