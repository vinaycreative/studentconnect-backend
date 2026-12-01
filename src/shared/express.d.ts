export interface InstituteAuthContext {
  authId: string;
  sessionId: string;
  accessToken: string;
  instituteId?: string;
}

declare global {
  namespace Express {
    interface Request {
      requestId?: string;
      instituteAuth?: InstituteAuthContext;
    }
  }
}

export {};
