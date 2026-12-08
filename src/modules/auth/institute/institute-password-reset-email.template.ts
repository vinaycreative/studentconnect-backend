import {
  formatExpiryLabel,
  type RenderedEmail,
  renderStudentConnectEmail,
  validateHttpUrl,
} from '../../../shared/email-template.js';
import type { PasswordResetNotice } from './institute-auth.types.js';

export const buildInstitutePasswordResetEmail = (notice: PasswordResetNotice): RenderedEmail => {
  const resetUrl = validateHttpUrl(notice.resetUrl, 'Password reset URL');

  return renderStudentConnectEmail({
    subject: 'Reset your StudentConnect password',
    preheader: 'Reset your StudentConnect institute password.',
    heading: 'Reset your password',
    greetingText: 'Hello,',
    introText: 'Use the button below to choose a new password for your StudentConnect institute account.',
    cta: { label: 'Reset Password', url: resetUrl },
    expiryLabel: formatExpiryLabel(notice.expiresAt),
    expirySentencePrefix: 'This password reset link is single-use and valid for',
    footerDisclaimer:
      'If you did not request a password reset for StudentConnect, you can safely ignore this email.',
  });
};
