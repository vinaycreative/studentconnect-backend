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

export interface InstituteRbacContext {
  instituteId: string;
  memberId: string;
  isOwner: boolean;
  roles: Array<{
    id: string;
    name: string;
    system_key: string | null;
  }>;
  permissions: string[];
}

export interface BranchSummary {
  id: string;
  code: string;
  name: string;
  is_default: boolean;
  status: 'active' | 'inactive' | 'archived';
}

export interface BranchAccessContext {
  instituteId: string;
  memberId: string;
  branchAccessType: 'all' | 'selected';
  isAllBranches: boolean;
  branches: BranchSummary[];
  allowedBranchIds: string[];
  activeBranchIds: string[];
}

export interface BranchContext {
  branchId: string;
  branch: BranchSummary;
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

export interface StudentAuthContext {
  authId: string;
  sessionId: string;
  accessToken: string;
}

export interface SubscriptionMiddlewareContext {
  instituteId: string;
  subscriptionStatus: 'unsubscribed' | 'active' | 'expired' | 'cancelled';
  subscriptionId: string | null;
  accessMode?: 'full' | 'read_only' | 'denied';
}

declare global {
  namespace Express {
    interface Request {
      requestId?: string;
      instituteAuth?: InstituteAuthContext;
      instituteContext?: InstituteContext;
      instituteRbac?: InstituteRbacContext;
      branchAccess?: BranchAccessContext;
      branchContext?: BranchContext;
      subscriptionContext?: SubscriptionMiddlewareContext;
      platformAuth?: PlatformAuthContext;
      platformRbac?: PlatformRbacContext;
      studentAuth?: StudentAuthContext;
    }
  }
}

export {};
