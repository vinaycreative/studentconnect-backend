import {
  escapeHtml,
  formatExpiryLabel,
  type RenderedEmail,
  renderStudentConnectEmail,
  sanitizeSingleLine,
  validateHttpUrl,
} from '../../../shared/email-template.js';
import type { MemberInvitationNotice } from './members.types.js';

export const buildMemberInvitationEmail = (notice: MemberInvitationNotice): RenderedEmail => {
  const invitationUrl = validateHttpUrl(notice.invitationUrl, 'Invitation URL');
  const instituteName = sanitizeSingleLine(notice.instituteName);
  const expiryLabel = formatExpiryLabel(notice.expiresAt);

  const actionCopy = notice.accountExists
    ? 'Sign in with your existing StudentConnect account to accept this invitation.'
    : 'Accept this invitation below to set your password and join the workspace.';

  return renderStudentConnectEmail({
    subject: `You're invited to join ${instituteName} on StudentConnect`,
    preheader: `Join ${instituteName} on StudentConnect.`,
    heading: `Join ${instituteName}`,
    greetingText: 'Hello,',
    introText: `You have been invited to join "${instituteName}" on StudentConnect. ${actionCopy}`,
    introHtml: `You have been invited to join <strong>${escapeHtml(instituteName)}</strong> on StudentConnect. ${escapeHtml(actionCopy)}`,
    cta: {
      label: 'Accept Invitation',
      url: invitationUrl,
    },
    expiryLabel,
    expirySentencePrefix: 'This invitation link is valid for',
    footerDisclaimer:
      'If you were not expecting an invitation to this institute on StudentConnect, you can safely ignore this email.',
  });
};
