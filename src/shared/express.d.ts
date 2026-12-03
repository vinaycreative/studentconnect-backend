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

export interface PlatformAuthContext {
  authId: string;
  sessionId: string;
  accessToken: string;
}

export interface PlatformRbacContext {
  roles: Array<{
    id: string;
    name: string;
    system_key: string | null;
  }>;
  permissions: string[];
}

export interface SubscriptionMiddlewareContext {
  instituteId: string;
  subscriptionStatus: 'unsubscribed' | 'active' | 'expired' | 'cancelled';
  subscriptionId: string | null;
}

declare global {
  namespace Express {
    interface Request {
      requestId?: string;
      instituteAuth?: InstituteAuthContext;
      instituteContext?: InstituteContext;
      subscriptionContext?: SubscriptionMiddlewareContext;
      platformAuth?: PlatformAuthContext;
      platformRbac?: PlatformRbacContext;
    }
  }
}

export {};
