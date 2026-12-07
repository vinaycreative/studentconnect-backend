import {
  formatExpiryLabel,
  type RenderedEmail,
  renderStudentConnectEmail,
} from '../../../shared/email-template.js';
import type { PlatformOnboardingNotice } from './platform-auth.types.js';

export const buildPlatformOnboardingEmail = (notice: PlatformOnboardingNotice): RenderedEmail => {
  const expiryLabel = formatExpiryLabel(notice.expiresAt);

  return renderStudentConnectEmail({
    subject: 'Complete your StudentConnect platform onboarding',
    preheader: 'Your StudentConnect platform operator account is ready for onboarding.',
    heading: 'Complete platform onboarding',
    greetingText: 'Hello,',
    introText:
      'A StudentConnect platform operator account has been provisioned for you. Use the onboarding token below to set your password and enroll multi-factor authentication.',
    tokenBlock: {
      label: 'Onboarding token',
      token: notice.token,
    },
    expiryLabel,
    expirySentencePrefix: 'This onboarding token is single-use and valid for',
    footerDisclaimer:
      'If you did not expect a StudentConnect platform account, please contact your platform administrator.',
  });
};
