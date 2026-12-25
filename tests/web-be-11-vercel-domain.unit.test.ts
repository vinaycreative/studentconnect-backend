import { afterEach, describe, expect, it, vi } from 'vitest';
import { hasOwnershipTxtRecord, isPublicIpv4, isPublicIpv6, ownershipRecordName } from '../src/modules/websites/domain-verification.service.js';

const previousVercelEnv = {
  token: process.env.VERCEL_API_TOKEN,
  team: process.env.VERCEL_TEAM_ID,
  project: process.env.VERCEL_WEBSITE_PROJECT_ID,
};
afterEach(() => {
  process.env.VERCEL_API_TOKEN = previousVercelEnv.token;
  process.env.VERCEL_TEAM_ID = previousVercelEnv.team;
  process.env.VERCEL_WEBSITE_PROJECT_ID = previousVercelEnv.project;
});

describe('WEB-BE-11 Vercel provider contract', () => {
  it('uses the configured project, team and bearer token with validated provider responses', async () => {
    process.env.VERCEL_API_TOKEN = 'test-server-token';
    process.env.VERCEL_TEAM_ID = 'team-test';
    process.env.VERCEL_WEBSITE_PROJECT_ID = 'prj-test';
    vi.resetModules();
    const calls: { url: URL; init?: RequestInit }[] = [];
    const fetcher: typeof fetch = async (input, init) => {
      calls.push({ url: new URL(String(input)), init });
      return new Response(JSON.stringify({ name: 'alpha.example.com', apexName: 'example.com', projectId: 'prj-test', verified: true }), { status: 200 });
    };
    const { VercelClient } = await import('../src/modules/websites/vercel-client.js');
    const client = new VercelClient(fetcher);
    const domain = await client.getProjectDomain('alpha.example.com');
    expect(domain).toMatchObject({ name: 'alpha.example.com', projectId: 'prj-test', verified: true });
    expect(calls[0]?.url.toString()).toContain('/v9/projects/prj-test/domains/alpha.example.com?teamId=team-test');
    expect(new Headers(calls[0]?.init?.headers).get('authorization')).toBe('Bearer test-server-token');
    expect(JSON.stringify(domain)).not.toContain('test-server-token');
  });

  it('rejects malformed provider responses and never retries a timed-out mutation', async () => {
    process.env.VERCEL_API_TOKEN = 'test-server-token';
    process.env.VERCEL_TEAM_ID = 'team-test';
    process.env.VERCEL_WEBSITE_PROJECT_ID = 'prj-test';
    vi.resetModules();
    let calls = 0;
    const invalidClient = new (await import('../src/modules/websites/vercel-client.js')).VercelClient(async () => {
      calls += 1;
      return new Response(JSON.stringify({ name: 'alpha.example.com', projectId: 'wrong', verified: 'yes' }), { status: 200 });
    });
    await expect(invalidClient.getProjectDomain('alpha.example.com')).rejects.toMatchObject({ code: 'VERCEL_INVALID_RESPONSE' });
    const timedOutClient = new (await import('../src/modules/websites/vercel-client.js')).VercelClient(async () => {
      calls += 1;
      const error = new Error('timeout'); error.name = 'TimeoutError'; throw error;
    });
    await expect(timedOutClient.addProjectDomain('alpha.example.com')).rejects.toMatchObject({ code: 'VERCEL_TIMEOUT' });
    expect(calls).toBe(2);
  });

  it('uses documented provider mutation, configuration, verification and removal endpoints', async () => {
    process.env.VERCEL_API_TOKEN = 'test-server-token';
    process.env.VERCEL_TEAM_ID = 'team-test';
    process.env.VERCEL_WEBSITE_PROJECT_ID = 'prj-test';
    vi.resetModules();
    const calls: string[] = [];
    const fetcher: typeof fetch = async (input, init) => {
      const url = new URL(String(input)); calls.push(`${init?.method ?? 'GET'} ${url.pathname}?teamId=${url.searchParams.get('teamId')}`);
      if (url.pathname.endsWith('/config')) return new Response(JSON.stringify({ configuredBy: 'CNAME', misconfigured: false, recommendedCNAME: [{ rank: 1, value: 'cname.vercel-dns.com' }], recommendedIPv4: [] }), { status: 200 });
      if (init?.method === 'DELETE') return new Response(null, { status: 204 });
      return new Response(JSON.stringify({ name: 'alpha.example.com', apexName: 'example.com', projectId: 'prj-test', verified: true, verification: [] }), { status: 200 });
    };
    const { VercelClient } = await import('../src/modules/websites/vercel-client.js');
    const client = new VercelClient(fetcher);
    await client.addProjectDomain('alpha.example.com');
    await client.verifyProjectDomain('alpha.example.com');
    expect((await client.getDomainConfig('alpha.example.com')).configuredBy).toBe('CNAME');
    await client.removeProjectDomain('alpha.example.com');
    expect(calls).toEqual([
      'POST /v10/projects/prj-test/domains?teamId=team-test',
      'POST /v9/projects/prj-test/domains/alpha.example.com/verify?teamId=team-test',
      'GET /v6/domains/alpha.example.com/config?teamId=team-test',
      'DELETE /v9/projects/prj-test/domains/alpha.example.com?teamId=team-test',
    ]);
  });

  it('fails closed when provider scope or credentials are missing', async () => {
    delete process.env.VERCEL_API_TOKEN;
    process.env.VERCEL_TEAM_ID = 'team-test';
    process.env.VERCEL_WEBSITE_PROJECT_ID = 'prj-test';
    vi.resetModules();
    const { VercelClient } = await import('../src/modules/websites/vercel-client.js');
    const client = new VercelClient(async () => { throw new Error('must not call provider'); });
    expect(client.isConfigured()).toBe(false);
    await expect(client.getProjectDomain('alpha.example.com')).rejects.toMatchObject({ code: 'VERCEL_INTEGRATION_UNAVAILABLE' });
  });

  it('verifies the exact StudentConnect TXT value and pins only public IPv4 targets', async () => {
    expect(ownershipRecordName('alpha.example.com')).toBe('_studentconnect-verification.alpha.example.com');
    expect(await hasOwnershipTxtRecord('alpha.example.com', 'fresh-token', async () => [['fresh-', 'token'], ['other']])).toBe(true);
    expect(await hasOwnershipTxtRecord('alpha.example.com', 'fresh-token', async () => [['stale-token']])).toBe(false);
    expect(isPublicIpv4('76.223.54.146')).toBe(true);
    for (const address of ['127.0.0.1', '10.0.0.1', '169.254.10.1', '192.168.1.1', '100.64.1.1']) expect(isPublicIpv4(address)).toBe(false);
    expect(isPublicIpv6('2606:4700:4700::1111')).toBe(true);
    for (const address of ['::1', 'fc00::1', 'fe80::1', 'ff02::1', '2001:db8::1']) expect(isPublicIpv6(address)).toBe(false);
  });
});
