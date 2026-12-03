export interface InstituteAuthContext {
  authId: string;
  sessionId: string;
  accessToken: string;
  instituteId?: string;
}

export interface InstituteContext {
  instituteId: string;
  memberId: string;
  branchAccessType: 'all' | 'selected';
  isOwner: boolean;
  instituteStatus: 'pending' | 'active' | 'suspended';
}

declare global {
  namespace Express {
    interface Request {
      requestId?: string;
      instituteAuth?: InstituteAuthContext;
      instituteContext?: InstituteContext;
    }
  }
}

export {};
