import { randomInt, randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { type ActivationNotice, createAuthService } from '../src/modules/auth/institute/index.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import { getRegistrationRefs } from './helpers/registration.js';

const enabled=Boolean(env.SUPABASE_URL&&env.SUPABASE_PUBLISHABLE_KEY&&(env.SUPABASE_SECRET_KEY||env.SUPABASE_SERVICE_ROLE_KEY)&&env.SUPABASE_JWT_SECRET);
const live=enabled?describe:describe.skip;

live('WEB-BE-07 public hostname resolution (local Supabase)',()=>{
  const notices:ActivationNotice[]=[];const authIds:string[]=[];const instituteIds:string[]=[];
  const testApp=createApp({institutesRouter:createInstitutesRouter({auth:createAuthService({sendActivation:(notice)=>{notices.push(notice);}})})});
  afterAll(async()=>{
    for(const instituteId of instituteIds)await adminDb().from('institutes').update({status:'deactivated'}).eq('id',instituteId);
    if(authIds.length)await adminDb().from('institute_auth').update({status:'disabled'}).in('id',authIds);
  });
  it('resolves only the derived default hostname after publication and ignores Host headers',async()=>{
    const suffix=randomUUID().slice(0,8),email=`webbe07-${suffix}@example.test`,phone=`+1555${randomInt(1000000,9999999)}`;
    await request(testApp).post('/v1/institutes/register').send({first_name:'Domain',last_name:'Owner',email,phone,institute_name:`Domain ${suffix}`,city:'Boston',state:'MA'}).expect(201);
    const refs=await getRegistrationRefs(email);authIds.push(refs.authId);instituteIds.push(refs.instituteId);
    const activation=notices.find((item)=>item.authId===refs.authId)!;
    const activated=await request(testApp).post('/v1/institutes/activate').send({token:activation.token,password:'OwnerPassword123!'}).expect(200);
    const headers={Authorization:`Bearer ${activated.body.data.access_token as string}`},base=`/v1/institutes/${refs.instituteId}`;
    await request(testApp).post(`${base}/setup`).set(headers).send({}).expect(200);
    const website=await request(testApp).post(`${base}/website/initialize`).set(headers).send({}).expect(201);
    const slug=website.body.data.website.slug as string;
    await request(testApp).post(`${base}/website/publish`).set(headers).send({expected_revision:1}).expect(200);
    const hostname=`${slug}.${env.WEBSITE_BASE_DOMAIN}`;
    const resolved=await request(testApp).get('/v1/public/websites/resolve').query({hostname}).set('Host','untrusted.invalid').expect(200);
    expect(resolved.body.data).toEqual({slug,requested_hostname:hostname,primary_hostname:hostname,primary_url:env.WEBSITE_PROTOCOL+'://'+hostname+(env.WEBSITE_PORT?':'+env.WEBSITE_PORT:'') ,redirect_required:false});
    expect(JSON.stringify(resolved.body)).not.toContain(refs.instituteId);
    await request(testApp).get('/v1/public/websites/resolve').query({hostname:`nested.${hostname}`}).expect(404);
    await request(testApp).get('/v1/public/websites/resolve').query({hostname:`api.${env.WEBSITE_BASE_DOMAIN}`}).expect(404);
    await request(testApp).get('/v1/public/websites/resolve').query({hostname:env.WEBSITE_BASE_DOMAIN}).expect(404);

    const admin=adminDb() as unknown as SupabaseClient,root=`webbe07-${suffix}.com`,tokenOne=randomUUID().replaceAll('-','');
    const first=await admin.rpc('register_website_domain' as never,{p_website_id:website.body.data.website.id,p_actor_member_id:refs.ownerMemberId,p_hostname:root,p_registrable_domain:root,p_token:tokenOne} as never);
    expect(first.error).toBeNull();expect((first.data as {status:string;verification_token:string}).status).toBe('pending_verification');expect((first.data as {verification_token:string}).verification_token).toBe(tokenOne);
    const pair=await admin.rpc('register_website_domain' as never,{p_website_id:website.body.data.website.id,p_actor_member_id:refs.ownerMemberId,p_hostname:`www.${root}`,p_registrable_domain:root,p_token:randomUUID().replaceAll('-','')} as never);
    expect(pair.error).toBeNull();
    const unrelated=await admin.rpc('register_website_domain' as never,{p_website_id:website.body.data.website.id,p_actor_member_id:refs.ownerMemberId,p_hostname:`other-${suffix}.example.net`,p_registrable_domain:'example.net',p_token:randomUUID().replaceAll('-','')} as never);
    expect(unrelated.error?.message).toContain('WEBSITE_DOMAIN_LIMIT_REACHED');
    const domainId=(first.data as {id:string;provider_operation_id:string}).id,firstOperationId=(first.data as {provider_operation_id:string}).provider_operation_id;
    await admin.from('website_domains').update({provider_domain_id:root}).eq('id',domainId);
    const disconnected=await admin.rpc('disconnect_website_domain' as never,{p_website_id:website.body.data.website.id,p_actor_member_id:refs.ownerMemberId,p_domain_id:domainId} as never);
    expect(disconnected.error).toBeNull();expect((disconnected.data as {status:string;verification_token:string|null;provider_cleanup_pending:boolean;provider_operation_id:string}).status).toBe('disconnected');expect((disconnected.data as {verification_token:string|null}).verification_token).toBeNull();expect((disconnected.data as {provider_cleanup_pending:boolean}).provider_cleanup_pending).toBe(true);expect((disconnected.data as {provider_operation_id:string}).provider_operation_id).not.toBe(firstOperationId);
    const blockedReclaim=await admin.rpc('register_website_domain' as never,{p_website_id:website.body.data.website.id,p_actor_member_id:refs.ownerMemberId,p_hostname:root,p_registrable_domain:root,p_token:randomUUID().replaceAll('-','')} as never);expect(blockedReclaim.error?.message).toContain('WEBSITE_DOMAIN_CLEANUP_PENDING');
    await admin.from('website_domains').update({provider_domain_id:null,provider_cleanup_pending:false}).eq('id',domainId);
    const freshToken=randomUUID().replaceAll('-','');const reconnected=await admin.rpc('register_website_domain' as never,{p_website_id:website.body.data.website.id,p_actor_member_id:refs.ownerMemberId,p_hostname:root,p_registrable_domain:root,p_token:freshToken} as never);
    expect(reconnected.error).toBeNull();expect((reconnected.data as {status:string;verification_token:string}).status).toBe('pending_verification');expect((reconnected.data as {verification_token:string}).verification_token).toBe(freshToken);
    const claimOperation=(reconnected.data as {provider_operation_id:string}).provider_operation_id,newVerificationOperation=randomUUID();
    await admin.from('website_domains').update({provider_operation_id:newVerificationOperation,provider_operation_pending:true}).eq('id',domainId).eq('provider_operation_id',claimOperation);
    const staleProviderResult=await admin.from('website_domains').update({status:'active',ownership_verified_at:new Date().toISOString(),routing_verified_at:new Date().toISOString(),ssl_ready_at:new Date().toISOString(),provider_operation_pending:false}).eq('id',domainId).eq('provider_operation_id',claimOperation).select('id').maybeSingle();
    expect(staleProviderResult.error).toBeNull();expect(staleProviderResult.data).toBeNull();
    const preserved=await admin.from('website_domains').select('status,provider_operation_id,provider_operation_pending').eq('id',domainId).single();
    expect(preserved.data).toMatchObject({status:'pending_verification',provider_operation_id:newVerificationOperation,provider_operation_pending:true});
  });
  it('fails closed for malformed hostname input',async()=>{
    await request(testApp).get('/v1/public/websites/resolve').query({hostname:'https://victim.example/path'}).expect(404);
  });
});
