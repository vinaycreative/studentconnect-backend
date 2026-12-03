export { getClientMeta, setRefreshCookie } from './institute-auth.controller.js';
export {
  createInstituteAuthRouter,
  instituteAuthRouter,
  type InstituteAuthRouterOptions,
} from './institute-auth.routes.js';
export {
  type ActivateInput,
  activateSchema,
  loginSchema,
  type RegisterInput,
  registerSchema,
  type ResendActivationInput,
  resendActivationSchema,
  type ResendInput,
  resendSchema,
  verifySchema,
} from './institute-auth.schema.js';
export {
  authService,
  buildActivationUrl,
  createAuthService,
  type AuthService,
  type AuthServiceOptions,
} from './institute-auth.service.js';
export type {
  ActivationNotice,
  ActivationRecord,
  AuthAccount,
  AuthAccountWithSecret,
  AuthSession,
  AuthSessionWithHash,
  AuthStatus,
  ClientMeta,
  IdentifierType,
  LoginResult,
  RegisterResult,
  SendActivationFn,
  SendVerifyFn,
  SessionView,
  SwitchWorkspaceResult,
  TokenBundle,
  VerifyNotice,
} from './institute-auth.types.js';
