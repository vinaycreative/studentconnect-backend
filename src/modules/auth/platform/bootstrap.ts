import { platformAuthService } from './platform-auth.service.js';

const main = async () => {
  const email = process.env.PLATFORM_BOOTSTRAP_EMAIL;
  const firstName = process.env.PLATFORM_BOOTSTRAP_FIRST_NAME;
  const lastName = process.env.PLATFORM_BOOTSTRAP_LAST_NAME;

  const result = await platformAuthService.bootstrapSuperadmin({
    ...(email ? { email } : {}),
    ...(firstName ? { firstName } : {}),
    ...(lastName !== undefined ? { lastName } : {}),
  });

  // Output only to operator stdout during explicit bootstrap execution.
  process.stdout.write(
    `${JSON.stringify(
      {
        auth_id: result.auth_id,
        email: result.email,
        onboarding_token: result.onboarding_token,
        expires_at: result.expires_at,
        next_steps: [
          'POST /v1/auth/platform/onboarding/complete with { token, password }',
          'POST /v1/auth/platform/mfa/enroll/confirm with { mfa_enroll_token, code }',
        ],
      },
      null,
      2,
    )}\n`,
  );
};

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : 'Bootstrap failed';
  process.stderr.write(`${message}\n`);
  process.exit(1);
});
