import { createHash, randomInt, randomUUID } from 'node:crypto';
import sharp from 'sharp';
import type { SupabaseClient } from '@supabase/supabase-js';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { createAuthService, type ActivationNotice } from '../src/modules/auth/institute/index.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import { getRegistrationRefs } from './helpers/registration.js';

const enabled = Boolean(env.SUPABASE_URL && env.SUPABASE_PUBLISHABLE_KEY && (env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY) && env.SUPABASE_JWT_SECRET);
const live = enabled ? describe : describe.skip;
const admin = () => adminDb() as unknown as SupabaseClient;

live('WEB-BE-13 secure website preview sessions (local Supabase)', () => {
  const notices: ActivationNotice[] = [];
  const authIds: string[] = [];
  const instituteIds: string[] = [];
  const app = createApp({ institutesRouter: createInstitutesRouter({ auth: createAuthService({ sendActivation: (notice) => { notices.push(notice); } }), rateLimitEnabled: false }) });
  afterAll(async () => {
    if (instituteIds.length) {
      for (const instituteId of instituteIds) {
        const files = await admin().from('shared_files').select('storage_key').eq('institute_id', instituteId).eq('storage_provider', 'supabase-storage');
        const keys = (files.data ?? []).map((file) => file.storage_key).filter((key) => key.startsWith(`${instituteId}/`));
        if (keys.length) await admin().storage.from('website-media-private').remove(keys);
        await admin().from('website_assets' as never).delete().eq('institute_id' as never, instituteId);
        await admin().from('shared_files').delete().eq('institute_id', instituteId).eq('storage_provider', 'supabase-storage');
      }
      await admin().from('website_preview_sessions' as never).delete().in('institute_id' as never, instituteIds);
      await admin().from('institutes').update({ status: 'deactivated' }).in('id', instituteIds);
    }
    if (authIds.length) await admin().from('institute_auth').update({ status: 'disabled' }).in('id', authIds);
  });

  it('rejects stale launches, atomically exchanges one-use tickets, serves the latest saved draft and honors revocation', async () => {
    const suffix = randomUUID().slice(0, 8), email = `webbe13-${suffix}@example.test`, phone = `+1555${randomInt(1000000, 9999999)}`;
    await request(app).post('/v1/institutes/register').send({ first_name: 'Preview', last_name: 'Owner', email, phone, institute_name: `Preview ${suffix}`, city: 'Boston', state: 'MA' }).expect(201);
    const refs = await getRegistrationRefs(email); authIds.push(refs.authId); instituteIds.push(refs.instituteId);
    const activation = [...notices].reverse().find((notice) => notice.authId === refs.authId)!;
    const activated = await request(app).post('/v1/institutes/activate').send({ token: activation.token, password: 'OwnerPassword123!' }).expect(200);
    const headers = { Authorization: `Bearer ${activated.body.data.access_token as string}` };
    const base = `/v1/institutes/${refs.instituteId}`, websitePath = `${base}/website`;
    await request(app).post(`${base}/setup`).set(headers).send({}).expect(200);
    await request(app).post(`${websitePath}/initialize`).set(headers).send({}).expect(201);

    await request(app).post(`${websitePath}/preview-sessions`).set(headers).send({ expected_revision: '1' }).expect(400);
    const first = await request(app).post(`${websitePath}/preview-sessions`).set(headers).send({ expected_revision: 1 }).expect(201);
    expect(first.body.data).toMatchObject({ session_id: expect.any(String), expires_in_seconds: 120, preview_origin: new URL(env.WEBSITE_PREVIEW_ORIGIN).origin });
    expect(first.body.data.ticket).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const persisted = await admin().from('website_preview_sessions' as never).select('ticket_hash,credential_hash').eq('institute_id' as never, refs.instituteId);
    expect((persisted.data as Array<{ ticket_hash: string; credential_hash: string | null }>)[0]).toMatchObject({ ticket_hash: expect.stringMatching(/^[a-f0-9]{64}$/), credential_hash: null });

    const config = await request(app).get(`${websitePath}/configuration`).set(headers).expect(200);
    const image = await sharp({ create: { width: 48, height: 32, channels: 3, background: '#456789' } }).png().toBuffer();
    const uploaded = await request(app).post(`${websitePath}/assets`).set(headers).set('Content-Type', 'application/octet-stream').set('x-file-name', 'preview.png').set('x-file-mime-type', 'image/png').set('x-website-asset-type', 'hero').set('x-website-alt-text', 'Preview image').send(image).expect(201);
    const assetId = uploaded.body.data.asset.id as string;
    const edited = { ...config.body.data.configuration, branding: { ...config.body.data.configuration.branding, display_name: `Saved ${suffix}` }, pages: config.body.data.configuration.pages.map((page: { type: string; sections: Array<Record<string, unknown>> }) => page.type === 'home' ? { ...page, sections: page.sections.map((section) => section.type === 'hero' ? { ...section, image_asset_id: assetId } : section) } : page) };
    const saved = await request(app).put(`${websitePath}/configuration`).set(headers).send({ expected_revision: 1, configuration: edited }).expect(200);
    await request(app).post(`${websitePath}/preview-sessions`).set(headers).send({ expected_revision: 1 }).expect(409);
    const launch = await request(app).post(`${websitePath}/preview-sessions`).set(headers).send({ expected_revision: saved.body.data.revision }).expect(201);
    const ticket = launch.body.data.ticket as string;
    const exchanged = await Promise.all([
      request(app).post('/v1/public/website-previews/exchange').send({ ticket }),
      request(app).post('/v1/public/website-previews/exchange').send({ ticket }),
    ]);
    expect(exchanged.map((response) => response.status).sort()).toEqual([200, 401]);
    const winner = exchanged.find((response) => response.status === 200)!;
    const credential = winner.body.data.preview_credential as string;
    expect(winner.body.data).toMatchObject({ expires_in_seconds: 600, cookie: { http_only: true, same_site: 'none', partitioned: true, path: '/preview', domain: null, max_age_seconds: 600 } });
    const sessionHeaders = { Authorization: `Bearer ${credential}` };
    const current = await request(app).get('/v1/public/website-previews/current').set(sessionHeaders).expect(200);
    expect(current.headers['cache-control']).toContain('no-store');
    expect(current.body.data).toMatchObject({ draft_revision: saved.body.data.revision, snapshot: { branding: { display_name: `Saved ${suffix}` } }, asset_url_template: '/v1/public/website-previews/assets/{assetId}' });
    expect(current.body.data.asset_previews).toBeUndefined();
    expect(current.body.data.snapshot.asset_references).toContainEqual(expect.objectContaining({ id: assetId, usage: 'hero' }));
    const protectedAsset = await request(app).get(`/v1/public/website-previews/assets/${assetId}`).set(sessionHeaders).expect(200);
    expect(protectedAsset.headers['content-type']).toContain('image/png');
    expect(protectedAsset.headers['cache-control']).toContain('no-store');
    await request(app).get(`/v1/public/website-previews/assets/${randomUUID()}`).set(sessionHeaders).expect(404);
    await request(app).delete(`${websitePath}/assets/${assetId}?mode=revoke`).set(headers).expect(200);
    await request(app).get(`/v1/public/website-previews/assets/${assetId}`).set(sessionHeaders).expect(404);
    const latestRevision = (await request(app).get(`${websitePath}/configuration`).set(headers).expect(200)).body.data.revision as number;
    await request(app).post('/v1/public/website-previews/exchange').send({ ticket }).expect(401);
    await request(app).get(`${websitePath}`).set(sessionHeaders).expect(401);

    const persistedSession = await admin().from('website_preview_sessions' as never).select('id').eq('institute_id' as never, refs.instituteId).not('credential_hash' as never, 'is', null).single();
    const previewSessionId = (persistedSession.data as unknown as { id: string } | null)!.id;
    await request(app).delete(`${websitePath}/preview-sessions/${previewSessionId}`).set(headers).expect(204);
    await request(app).get('/v1/public/website-previews/current').set(sessionHeaders).expect(401);

    const expiringPreviewLaunch = await request(app).post(`${websitePath}/preview-sessions`).set(headers).send({ expected_revision: latestRevision }).expect(201);
    const expiringPreview = await request(app).post('/v1/public/website-previews/exchange').send({ ticket: expiringPreviewLaunch.body.data.ticket }).expect(200);
    const expiringCredential = expiringPreview.body.data.preview_credential as string;
    const expiringCredentialHash = createHash('sha256').update(expiringCredential).digest('hex');
    await admin().from('website_preview_sessions' as never).update({ ticket_consumed_at: new Date(Date.now() - 11 * 60_000).toISOString(), preview_expires_at: new Date(Date.now() - 60_000).toISOString() } as never).eq('credential_hash' as never, expiringCredentialHash);
    await request(app).get('/v1/public/website-previews/current').set({ Authorization: `Bearer ${expiringCredential}` }).expect(401);

    const ineligibleLaunch = await request(app).post(`${websitePath}/preview-sessions`).set(headers).send({ expected_revision: latestRevision }).expect(201);
    const ineligiblePreview = await request(app).post('/v1/public/website-previews/exchange').send({ ticket: ineligibleLaunch.body.data.ticket }).expect(200);
    await admin().from('institutes').update({ status: 'suspended' }).eq('id', refs.instituteId);
    await request(app).get('/v1/public/website-previews/current').set({ Authorization: `Bearer ${ineligiblePreview.body.data.preview_credential as string}` }).expect(403);
    await admin().from('institutes').update({ status: 'active' }).eq('id', refs.instituteId);

    const expiringTicket = await request(app).post(`${websitePath}/preview-sessions`).set(headers).send({ expected_revision: latestRevision }).expect(201);
    const ticketHash = createHash('sha256').update(expiringTicket.body.data.ticket as string).digest('hex');
    await admin().from('website_preview_sessions' as never).update({ created_at: new Date(Date.now() - 130_000).toISOString(), ticket_expires_at: new Date(Date.now() - 10_000).toISOString() } as never).eq('ticket_hash' as never, ticketHash);
    await request(app).post('/v1/public/website-previews/exchange').send({ ticket: expiringTicket.body.data.ticket }).expect(401);

    const revokedTicket = await request(app).post(`${websitePath}/preview-sessions`).set(headers).send({ expected_revision: latestRevision }).expect(201);
    const authSession = await admin().from('institute_auth_sessions').select('id').eq('auth_id', refs.authId).order('created_at', { ascending: false }).limit(1).single();
    await admin().from('institute_auth_sessions').update({ revoked_at: new Date().toISOString() }).eq('id', authSession.data!.id);
    await request(app).post('/v1/public/website-previews/exchange').send({ ticket: revokedTicket.body.data.ticket }).expect(401);
  });
});
