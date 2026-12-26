import request from 'supertest';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { logger } from '../src/shared/logger.js';
import { hasLiveSupabase } from './helpers/live-supabase.js';
import { getRegistrationRefs } from './helpers/registration.js';

interface MailpitMessageSummary {
  ID: string;
  Subject: string;
  To: Array<{ Address: string; Name: string }>;
}

interface MailpitMessagesResponse {
  messages: MailpitMessageSummary[];
}

interface MailpitMessageDetail {
  ID: string;
  Subject: string;
  Text: string;
  HTML: string;
  From: { Address: string; Name: string };
  To: Array<{ Address: string; Name: string }>;
}

const mailpitBaseUrl = process.env.MAILPIT_URL ?? 'http://127.0.0.1:54324';
const hasLocalMailpitSmtp =
  hasLiveSupabase &&
  process.env.TEST_MODE !== 'remote' &&
  env.SMTP_HOST === '127.0.0.1' &&
  Boolean(env.SMTP_PORT);

const describeMailpit = hasLocalMailpitSmtp ? describe : describe.skip;

const waitForMailpitMessages = async (
  recipientEmail: string,
  expectedCount: number,
  timeoutMs = 10_000,
): Promise<MailpitMessageSummary[]> => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await fetch(
      `${mailpitBaseUrl}/api/v1/search?query=${encodeURIComponent(`to:${recipientEmail}`)}`,
    );
    if (res.ok) {
      const payload = (await res.json()) as MailpitMessagesResponse;
      if (payload.messages.length >= expectedCount) {
        return payload.messages;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error(`Timed out waiting for ${expectedCount} Mailpit email(s) for ${recipientEmail}`);
};

const fetchMailpitMessage = async (id: string): Promise<MailpitMessageDetail> => {
  const res = await fetch(`${mailpitBaseUrl}/api/v1/message/${encodeURIComponent(id)}`);
  if (!res.ok) {
    throw new Error(`Failed to fetch Mailpit message ${id}: ${res.status}`);
  }
  return (await res.json()) as MailpitMessageDetail;
};

const extractActivationToken = (content: string): string => {
  const match = content.match(/[?&]token=(sc_act_[A-Za-z0-9_-]+)/);
  if (!match?.[1]) {
    throw new Error('Activation token not found in delivered email content');
  }
  return match[1];
};

describeMailpit('institute activation email delivery via local Supabase Mailpit SMTP', () => {
  const createdAuthIds: string[] = [];
  const createdInstituteIds: string[] = [];
  const deliveredMessageIds: string[] = [];

  // Uses default createApp() wiring (no mocked sendActivation) so real Nodemailer + Mailpit are exercised.
  const app = createApp();

  afterAll(async () => {
    if (deliveredMessageIds.length > 0) {
      await fetch(`${mailpitBaseUrl}/api/v1/messages`, {
        method: 'DELETE',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ IDs: deliveredMessageIds }),
      }).catch(() => undefined);
    }
    if (createdInstituteIds.length > 0) {
      await adminDb()
        .from('institutes')
        .update({ status: 'deactivated' })
        .in('id', createdInstituteIds);
    }
    if (createdAuthIds.length > 0) {
      await adminDb().from('institute_auth').update({ status: 'disabled' }).in('id', createdAuthIds);
    }
  }, 15_000);

  it('delivers initial and resent activation emails via SMTP and activates the account with the delivered token', async () => {
    const infoSpy = vi.spyOn(logger, 'info');
    const errorSpy = vi.spyOn(logger, 'error');

    const suffix = Date.now();
    const email = `smtp.owner.${suffix}@example.com`;
    const phone = `+9193${String(suffix).slice(-8)}`;
    const instituteName = `Mailpit Academy ${suffix}`;
    const password = 'Password123!';

    // 1. Register institute through real router/service -> triggers real Nodemailer SMTP delivery
    const registerRes = await request(app).post('/v1/institutes/register').send({
      first_name: 'Riya',
      last_name: 'Kapoor',
      email,
      phone,
      institute_name: instituteName,
      city: 'Bengaluru',
      state: 'Karnataka',
    });

    expect(registerRes.status).toBe(201);
    expect(registerRes.body.data.message).toBe(
      'Registration successful. Please check your email to activate your account.',
    );

    const { authId, instituteId } = await getRegistrationRefs(email);
    createdAuthIds.push(authId);
    createdInstituteIds.push(instituteId);

    const initialSummaries = await waitForMailpitMessages(email, 1);
    const initialId = initialSummaries[0]!.ID;
    deliveredMessageIds.push(initialId);

    const initialEmail = await fetchMailpitMessage(initialId);
    expect(initialEmail.Subject).toBe(`Activate your StudentConnect account for ${instituteName}`);
    expect(initialEmail.To[0]?.Address).toBe(email);
    expect(initialEmail.HTML).toContain('Hi Riya,');
    expect(initialEmail.HTML).toContain(instituteName);
    expect(initialEmail.HTML).toContain('Activate Account');

    const firstToken = extractActivationToken(initialEmail.HTML);
    expect(extractActivationToken(initialEmail.Text)).toBe(firstToken);

    // 2. Resend activation after cooldown -> delivers new email and invalidates prior token
    await adminDb()
      .from('institute_auth')
      .update({ activation_sent_at: new Date(Date.now() - 120_000).toISOString() })
      .eq('id', authId);

    const resendRes = await request(app).post('/v1/institutes/resend-activation').send({ email });
    expect(resendRes.status).toBe(200);
    expect(resendRes.body).toEqual({ data: { sent: true } });

    const allSummaries = await waitForMailpitMessages(email, 2);
    const resendSummary = allSummaries.find((m) => m.ID !== initialId);
    expect(resendSummary).toBeDefined();
    deliveredMessageIds.push(resendSummary!.ID);

    const resendEmail = await fetchMailpitMessage(resendSummary!.ID);
    expect(resendEmail.Subject).toBe('Activate your StudentConnect account');
    expect(resendEmail.HTML).toContain('Activate Account');
    const secondToken = extractActivationToken(resendEmail.HTML);
    expect(secondToken).not.toBe(firstToken);

    // 3. Old token is rejected; newest delivered token activates account
    const staleActivate = await request(app)
      .post('/v1/institutes/activate')
      .send({ token: firstToken, password });
    expect(staleActivate.status).toBe(400);
    expect(staleActivate.body.error.code).toBe('INVALID_ACTIVATION_TOKEN');

    const activateRes = await request(app)
      .post('/v1/institutes/activate')
      .send({ token: secondToken, password });
    expect(activateRes.status).toBe(200);
    expect(activateRes.body.data.account.status).toBe('active');
    expect(activateRes.body.data.account.email_verified_at).toBeTruthy();
    expect(activateRes.body.data.access_token).toBeTruthy();
    expect(activateRes.body.data.setup_required).toBe(false);
    const { data: activatedInstitute } = await adminDb()
      .from('institutes')
      .select('status, settings')
      .eq('id', instituteId)
      .single();
    expect(activatedInstitute?.status).toBe('active');
    expect(activatedInstitute?.settings).toMatchObject({ onboarding: { completed: true } });

    // 4. Resending activation for an already-activated account returns a clear 409 error
    const alreadyActivatedRes = await request(app)
      .post('/v1/institutes/resend-activation')
      .send({ email });
    expect(alreadyActivatedRes.status).toBe(409);
    expect(alreadyActivatedRes.body).toEqual({
      error: {
        code: 'ACCOUNT_ALREADY_ACTIVATED',
        message: 'Account is already activated. Please sign in instead.',
      },
    });

    // Unknown email still returns 200 without sending an email
    const unknownRes = await request(app)
      .post('/v1/institutes/resend-activation')
      .send({ email: `unknown.${suffix}@example.com` });
    expect(unknownRes.status).toBe(200);
    expect(unknownRes.body).toEqual({ data: { sent: true } });

    // 5. Verify activation tokens were never logged
    const allLogs = JSON.stringify([...infoSpy.mock.calls, ...errorSpy.mock.calls]);
    expect(allLogs).not.toContain(firstToken);
    expect(allLogs).not.toContain(secondToken);
    expect(errorSpy).not.toHaveBeenCalled();

    infoSpy.mockRestore();
    errorSpy.mockRestore();
  });
});
