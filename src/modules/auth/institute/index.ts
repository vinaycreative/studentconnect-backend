export { getClientMeta, setRefreshCookie } from './institute-auth.controller.js';
export {
  createInstituteAuthRouter,
  instituteAuthRouter,
  type InstituteAuthRouterOptions,
} from './institute-auth.routes.js';
export {
  type ActivateInput,
  type ActivationStatusInput,
  activateSchema,
  activationStatusSchema,
  forgotPasswordSchema,
  passwordResetStatusSchema,
  resetPasswordSchema,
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
  createSmtpSendPasswordReset,
  createSmtpSendVerify,
  type AuthService,
  type AuthServiceOptions,
} from './institute-auth.service.js';
export type {
  ActivationNotice,
  ActivationRecord,
  ActivationStatus,
  AuthAccount,
  AuthAccountWithSecret,
  AuthSession,
  AuthSessionWithHash,
  AuthStatus,
  PasswordResetNotice,
  PasswordResetStatus,
  SendPasswordResetFn,
  ClientMeta,
  IdentifierType,
  LoginResult,
  SendActivationFn,
  SendVerifyFn,
  SessionView,
  TrialActivationSummary,
  SwitchWorkspaceResult,
  TokenBundle,
  VerifyNotice,
} from './institute-auth.types.js';
