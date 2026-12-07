import {
  escapeHtml,
  formatExpiryLabel,
  type RenderedEmail,
  renderStudentConnectEmail,
  sanitizeSingleLine,
  validateHttpUrl,
} from '../../../shared/email-template.js';
import type { ActivationNotice, VerifyNotice } from './institute-auth.types.js';

export type { RenderedEmail };

export const buildInstituteActivationEmail = (notice: ActivationNotice): RenderedEmail => {
  const activationUrl = validateHttpUrl(notice.activationUrl, 'Activation URL');
  const recipientName = notice.recipientName ? sanitizeSingleLine(notice.recipientName) : undefined;
  const instituteName = notice.instituteName ? sanitizeSingleLine(notice.instituteName) : undefined;
  const expiryLabel = formatExpiryLabel(notice.expiresAt);

  const subject = instituteName
    ? `Activate your StudentConnect account for ${instituteName}`
    : 'Activate your StudentConnect account';

  const greetingText = recipientName ? `Hi ${recipientName},` : 'Hello,';

  const introText = instituteName
    ? `Your institute workspace "${instituteName}" has been registered on StudentConnect. Activate your account below to set your password and complete workspace setup.`
    : 'Use the activation link below to verify your email address, set your password, and access your StudentConnect institute account.';

  const introHtml = instituteName
    ? `Your institute workspace <strong>${escapeHtml(instituteName)}</strong> has been registered on StudentConnect. Activate your account below to set your password and complete workspace setup.`
    : 'Use the button below to verify your email address, set your password, and access your StudentConnect institute account.';

  const preheader = instituteName
    ? `Activate your StudentConnect account for ${instituteName}.`
    : 'Activate your StudentConnect institute account.';

  return renderStudentConnectEmail({
    subject,
    preheader,
    heading: 'Activate your account',
    greetingText,
    introText,
    introHtml,
    cta: {
      label: 'Activate Account',
      url: activationUrl,
    },
    expiryLabel,
    expirySentencePrefix: 'This activation link is single-use and valid for',
    footerDisclaimer:
      'If you did not register or request an activation link for StudentConnect, you can safely ignore this email.',
  });
};

export const buildInstituteVerificationEmail = (notice: VerifyNotice): RenderedEmail => {
  const expiryLabel = formatExpiryLabel(notice.expiresAt);
  const identifier = sanitizeSingleLine(notice.identifier);

  return renderStudentConnectEmail({
    subject: 'Verify your StudentConnect email address',
    preheader: 'Verify your email address on StudentConnect.',
    heading: 'Verify your email address',
    greetingText: 'Hello,',
    introText: `Use the verification token below to confirm ${identifier} on your StudentConnect institute account.`,
    introHtml: `Use the verification token below to confirm <strong>${escapeHtml(identifier)}</strong> on your StudentConnect institute account.`,
    tokenBlock: {
      label: 'Verification token',
      token: notice.token,
    },
    expiryLabel,
    expirySentencePrefix: 'This verification token is valid for',
    footerDisclaimer:
      'If you did not request email verification on StudentConnect, you can safely ignore this email.',
  });
};
