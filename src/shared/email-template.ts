export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

export interface EmailLayoutOptions {
  subject: string;
  preheader: string;
  heading: string;
  greetingText: string;
  introText: string;
  introHtml?: string;
  cta?: {
    label: string;
    url: string;
  };
  tokenBlock?: {
    label: string;
    token: string;
  };
  expiryLabel?: string;
  expirySentencePrefix?: string;
  footerDisclaimer?: string;
}

export const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

export const sanitizeSingleLine = (value: string): string => value.replace(/[\r\n]+/g, ' ').trim();

export const validateHttpUrl = (rawUrl: string, label = 'URL'): string => {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`${label} must use HTTP or HTTPS`);
  }
  return parsed.toString();
};

export const formatExpiryLabel = (expiresAtIso: string): string => {
  const date = new Date(expiresAtIso);
  if (Number.isNaN(date.getTime())) {
    return expiresAtIso;
  }

  const formattedUtc = new Intl.DateTimeFormat('en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'UTC',
  }).format(date);

  const remainingMs = date.getTime() - Date.now();
  if (remainingMs <= 0) {
    return `${formattedUtc} UTC`;
  }

  const remainingHours = Math.round(remainingMs / (60 * 60 * 1000));
  if (remainingHours >= 1) {
    const unit = remainingHours === 1 ? 'hour' : 'hours';
    return `about ${remainingHours} ${unit} (until ${formattedUtc} UTC)`;
  }

  const remainingMinutes = Math.max(1, Math.round(remainingMs / (60 * 1000)));
  const unit = remainingMinutes === 1 ? 'minute' : 'minutes';
  return `about ${remainingMinutes} ${unit} (until ${formattedUtc} UTC)`;
};

export const renderStudentConnectEmail = (options: EmailLayoutOptions): RenderedEmail => {
  const subject = sanitizeSingleLine(options.subject);
  const preheader = sanitizeSingleLine(options.preheader);
  const heading = sanitizeSingleLine(options.heading);
  const safeUrl = options.cta ? validateHttpUrl(options.cta.url, 'Action URL') : undefined;
  const safeHref = safeUrl ? escapeHtml(safeUrl) : undefined;
  const disclaimer =
    options.footerDisclaimer ??
    'If you did not request this email for StudentConnect, you can safely ignore it.';

  const ctaHtml =
    options.cta && safeHref
      ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 24px 0;">
                  <tr>
                    <td align="center" bgcolor="#2563eb" style="border-radius:8px;">
                      <a class="cta-button" href="${safeHref}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:13px 24px;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px;background-color:#2563eb;">
                        ${escapeHtml(options.cta.label)}
                      </a>
                    </td>
                  </tr>
                </table>`
      : '';

  const fallbackLinkHtml = safeHref
    ? `<div style="margin:0 0 20px 0;padding:12px 14px;background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;">
                  <p style="margin:0 0 6px 0;font-size:12px;font-weight:600;color:#475569;">
                    Button not working? Copy and paste this link into your browser:
                  </p>
                  <p style="margin:0;font-size:12px;line-height:1.5;word-break:break-all;color:#2563eb;">
                    <a href="${safeHref}" target="_blank" rel="noopener noreferrer" style="color:#2563eb;text-decoration:underline;">${safeHref}</a>
                  </p>
                </div>`
    : '';

  const tokenBlockHtml = options.tokenBlock
    ? `<div style="margin:0 0 20px 0;padding:14px 16px;background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;">
                  <p style="margin:0 0 6px 0;font-size:12px;font-weight:600;color:#475569;">
                    ${escapeHtml(options.tokenBlock.label)}
                  </p>
                  <p style="margin:0;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:13px;line-height:1.5;word-break:break-all;color:#0f172a;">
                    ${escapeHtml(options.tokenBlock.token)}
                  </p>
                </div>`
    : '';

  const expiryPrefix = options.expirySentencePrefix ?? 'This link is single-use and valid for';
  const expiryHtml = options.expiryLabel
    ? `<p style="margin:0 0 16px 0;font-size:13px;line-height:1.6;color:#475569;">
                  ${escapeHtml(expiryPrefix)} <strong>${escapeHtml(options.expiryLabel)}</strong>.
                </p>`
    : '';

  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta http-equiv="X-UA-Compatible" content="IE=edge" />
    <title>${escapeHtml(subject)}</title>
    <style>
      @media only screen and (max-width: 600px) {
        .email-container {
          width: 100% !important;
        }
        .email-card {
          padding: 24px 20px !important;
          border-radius: 8px !important;
        }
        .cta-button {
          display: block !important;
          width: 100% !important;
          text-align: center !important;
          box-sizing: border-box !important;
        }
      }
    </style>
  </head>
  <body style="margin:0;padding:0;background-color:#f4f6f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;-webkit-font-smoothing:antialiased;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">
      ${escapeHtml(preheader)}
    </div>
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color:#f4f6f9;padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" class="email-container" cellpadding="0" cellspacing="0" border="0" width="560" style="max-width:560px;width:100%;">
            <tr>
              <td style="padding:0 0 16px 4px;">
                <span style="display:inline-block;font-size:18px;font-weight:700;letter-spacing:-0.02em;color:#0f172a;">
                  Student<span style="color:#2563eb;">Connect</span>
                </span>
              </td>
            </tr>
            <tr>
              <td class="email-card" style="background-color:#ffffff;border:1px solid #e2e8f0;border-radius:12px;padding:32px 32px 28px 32px;box-shadow:0 1px 3px rgba(15,23,42,0.05);">
                <h1 style="margin:0 0 16px 0;font-size:22px;line-height:1.3;font-weight:700;color:#0f172a;">
                  ${escapeHtml(heading)}
                </h1>
                <p style="margin:0 0 12px 0;font-size:15px;line-height:1.6;color:#334155;">
                  ${escapeHtml(options.greetingText)}
                </p>
                <p style="margin:0 0 24px 0;font-size:15px;line-height:1.6;color:#334155;">
                  ${options.introHtml ?? escapeHtml(options.introText)}
                </p>
                ${ctaHtml}
                ${tokenBlockHtml}
                ${expiryHtml}
                ${fallbackLinkHtml}
                <p style="margin:0;font-size:12px;line-height:1.6;color:#64748b;border-top:1px solid #f1f5f9;padding-top:16px;">
                  ${escapeHtml(disclaimer)}
                </p>
              </td>
            </tr>
            <tr>
              <td style="padding:16px 4px 0 4px;font-size:12px;line-height:1.5;color:#64748b;">
                StudentConnect &middot; Institute Management Platform
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  const textLines = [
    `StudentConnect - ${heading}`,
    '',
    options.greetingText,
    '',
    options.introText,
  ];
  if (options.cta && safeUrl) {
    textLines.push('', `${options.cta.label}: ${safeUrl}`);
  }
  if (options.tokenBlock) {
    textLines.push('', `${options.tokenBlock.label}: ${options.tokenBlock.token}`);
  }
  if (options.expiryLabel) {
    textLines.push('', `${expiryPrefix} ${options.expiryLabel}.`);
  }
  textLines.push('', disclaimer);

  return {
    subject,
    html,
    text: textLines.join('\n'),
  };
};
