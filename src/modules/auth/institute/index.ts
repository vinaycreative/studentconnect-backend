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
  type ResendActivationInput,
  resendActivationSchema,
  type ResendInput,
  resendSchema,
  verifySchema,
} from './institute-auth.schema.js';
export {
  buildInstituteActivationEmail,
  buildInstituteVerificationEmail,
  type RenderedEmail,
} from './institute-activation-email.template.js';
export {
  authService,
  buildActivationUrl,
  createAuthService,
  createSmtpSendActivation,
  createSmtpSendVerify,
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
  SendActivationFn,
  SendVerifyFn,
  SessionView,
  SwitchWorkspaceResult,
  TokenBundle,
  VerifyNotice,
} from './institute-auth.types.js';
