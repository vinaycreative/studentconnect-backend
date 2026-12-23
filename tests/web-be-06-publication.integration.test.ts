import { randomInt, randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb, userDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { type ActivationNotice, createAuthService } from '../src/modules/auth/institute/index.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import { getRegistrationRefs } from './helpers/registration.js';

const enabled=Boolean(env.SUPABASE_URL&&env.SUPABASE_PUBLISHABLE_KEY&&(env.SUPABASE_SECRET_KEY||env.SUPABASE_SERVICE_ROLE_KEY)&&env.SUPABASE_JWT_SECRET);
const live=enabled?describe:describe.skip;

live('WEB-BE-06 draft preview and publication (local Supabase)',()=>{
 const notices:ActivationNotice[]=[];const authIds:string[]=[];const instituteIds:string[]=[];
 const testApp=createApp({institutesRouter:createInstitutesRouter({auth:createAuthService({sendActivation:(notice)=>{notices.push(notice);}}),rateLimitEnabled:false})});
 afterAll(async()=>{
  for(const instituteId of instituteIds)await adminDb().from('institutes').update({status:'deactivated'}).eq('id',instituteId);
  if(authIds.length)await adminDb().from('institute_auth').update({status:'disabled'}).in('id',authIds);
 });
 it('previews private drafts, atomically publishes and republishes snapshots, and preserves live revocation and unpublication state',async()=>{
  const suffix=randomUUID().slice(0,8),email=`webbe06-${suffix}@example.test`,phone=`+1555${randomInt(1000000,9999999)}`;
  await request(testApp).post('/v1/institutes/register').send({first_name:'Website',last_name:'Publisher',email,phone,institute_name:`Publication ${suffix}`,city:'Boston',state:'MA'}).expect(201);
  const refs=await getRegistrationRefs(email);authIds.push(refs.authId);instituteIds.push(refs.instituteId);
  const token=[...notices].reverse().find((notice)=>notice.authId===refs.authId)!.token;
  const activated=await request(testApp).post('/v1/institutes/activate').send({token,password:'OwnerPassword123!'}).expect(200);
  const headers={Authorization:`Bearer ${activated.body.data.access_token as string}`},base=`/v1/institutes/${refs.instituteId}`,path=`${base}/website`;
  await request(testApp).post(`${base}/setup`).set(headers).send({}).expect(200);
  const initialized=await request(testApp).post(`${path}/initialize`).set(headers).send({}).expect(201),websiteId=initialized.body.data.website.id as string;
  const preview=await request(testApp).get(`${path}/preview`).set(headers).expect(200);
  expect(preview.headers['cache-control']).toContain('no-store');expect(preview.headers['x-robots-tag']).toContain('noindex');
  expect(preview.body.data).toMatchObject({website:{id:websiteId,status:'draft'},draft_revision:1,snapshot:{snapshot_schema_version:1,website_identity:{id:websiteId},content:{courses:[],faculty:[],branches:[],achievements:[],testimonials:[]}}});
  expect(preview.body.data.validation.can_publish).toBe(true);
  const beforePublish=await (adminDb() as unknown as SupabaseClient).from('institute_websites' as never).select('status,published_config,published_revision,first_published_at,published_at,unpublished_at').eq('id' as never,websiteId).single();
  expect((beforePublish.data as {status:string;published_config:unknown}|null)).toMatchObject({status:'draft',published_config:null});

  const first=await request(testApp).post(`${path}/publish`).set(headers).send({expected_revision:1}).expect(200);
  const firstAt=first.body.data.website.first_published_at as string;
  expect(first.body.data.website).toMatchObject({status:'published',draft_revision:1,published_revision:1,unpublished_at:null});
  const firstSnapshot=first.body.data.website;
  const storedFirst=await (adminDb() as unknown as SupabaseClient).from('institute_websites' as never).select('published_config,published_revision,first_published_at').eq('id' as never,websiteId).single();
  expect((storedFirst.data as {published_config:{snapshot_schema_version:number;draft_revision:number;content:unknown}}|null)?.published_config).toMatchObject({snapshot_schema_version:1,draft_revision:1,content:{courses:[],faculty:[],branches:[],achievements:[],testimonials:[]}});
  await request(testApp).patch(`${path}/slug`).set(headers).send({slug:`locked-${suffix}`}).expect(409);

  const configuration=await request(testApp).get(`${path}/configuration`).set(headers).expect(200);
  const revised={...configuration.body.data.configuration,branding:{...configuration.body.data.configuration.branding,display_name:'New Draft Display'}};
  const saved=await request(testApp).put(`${path}/configuration`).set(headers).send({expected_revision:configuration.body.data.revision,configuration:revised}).expect(200);
  const overview=await request(testApp).get(`${path}`).set(headers).expect(200);
  expect(overview.body.data.website.has_unpublished_changes).toBe(true);expect(overview.body.data.effective_availability).toMatchObject({available:true,reason:null});
  const oldSnapshot=await (adminDb() as unknown as SupabaseClient).from('institute_websites' as never).select('published_config').eq('id' as never,websiteId).single();
  expect((oldSnapshot.data as {published_config:{branding:{display_name:string}}}|null)?.published_config.branding.display_name).not.toBe('New Draft Display');
  await request(testApp).post(`${path}/publish`).set(headers).send({expected_revision:1}).expect(409);
  const republished=await request(testApp).post(`${path}/publish`).set(headers).send({expected_revision:saved.body.data.revision}).expect(200);
  expect(republished.body.data.website.first_published_at).toBe(firstAt);
  expect(republished.body.data.website.published_revision).toBe(saved.body.data.revision);

  const course=await request(testApp).post(`${base}/courses`).set(headers).send({name:`Safe Course ${suffix}`,base_fee:345,branch_availability_type:'all'}).expect(201);
  const courseId=course.body.data.course.id as string;
  const profile=await request(testApp).put(`${path}/courses/${courseId}`).set(headers).send({short_description:'Approved summary',description:'Public course copy',eligibility:'Open enrollment',highlights:[],cover_asset_id:null,price_display_mode:'hidden',display_price:null,seo:{},is_visible:true,display_order:0}).expect(200);
  const profileId=profile.body.data.id as string;
  const afterProfile=await request(testApp).get(`${path}/configuration`).set(headers).expect(200);
  expect(afterProfile.body.data.revision).toBeGreaterThan(saved.body.data.revision);
  const selectCourse={...afterProfile.body.data.configuration,pages:afterProfile.body.data.configuration.pages.map((page:{type:string;sections:Array<Record<string,unknown>>})=>page.type==='home'?{...page,sections:page.sections.map((section)=>section.type==='featured_courses'?{...section,course_ids:[profileId]}:section)}:page)};
  const selected=await request(testApp).put(`${path}/configuration`).set(headers).send({expected_revision:afterProfile.body.data.revision,configuration:selectCourse}).expect(200);
  const staleProfileRevision=afterProfile.body.data.revision;
  await request(testApp).post(`${path}/publish`).set(headers).send({expected_revision:staleProfileRevision}).expect(409);
  await request(testApp).post(`${path}/publish`).set(headers).send({expected_revision:selected.body.data.revision}).expect(200);
  const courseStored=await (adminDb() as unknown as SupabaseClient).from('institute_websites' as never).select('published_config').eq('id' as never,websiteId).single();
  const courseSnapshot=(courseStored.data as {published_config:{content:{courses:Array<Record<string,unknown>>};pages:Array<{sections:Array<Record<string,unknown>>}>}}|null)!.published_config;
  expect(courseSnapshot.content.courses).toEqual([expect.objectContaining({id:profileId,name:`Safe Course ${suffix}`,price_display_mode:'hidden',display_price:null})]);
  expect(JSON.stringify(courseSnapshot)).not.toContain('base_fee');
  const eligibleBefore=await (adminDb() as unknown as SupabaseClient).rpc('website_published_content_eligible' as never,{p_website_id:websiteId,p_target_type:'course_profile',p_target_id:profileId} as never);
  expect(eligibleBefore.data).toBe(true);

  const suppression=await request(testApp).post(`${path}/revocations`).set(headers).send({target_type:'course_profile',target_id:profileId,reason:'Temporary safety removal'}).expect(200);
  expect(suppression.body.data).toMatchObject({target_type:'course_profile',target_id:profileId,revoked:true,restoration_supported:false});
  const eligibleAfter=await (adminDb() as unknown as SupabaseClient).rpc('website_published_content_eligible' as never,{p_website_id:websiteId,p_target_type:'course_profile',p_target_id:profileId} as never);
  expect(eligibleAfter.data).toBe(false);
  const safePreview=await request(testApp).get(`${path}/preview`).set(headers).expect(200);
  expect(safePreview.body.data.snapshot.content.courses).toEqual([]);
  expect(safePreview.body.data.validation.suppressed).toContainEqual(expect.objectContaining({code:'WEBSITE_COURSE_SUPPRESSED'}));

  const current=await request(testApp).get(`${path}/configuration`).set(headers).expect(200);
  await request(testApp).post(`${path}/publish`).set(headers).send({expected_revision:current.body.data.revision}).expect(200);
  const revokedStored=await (adminDb() as unknown as SupabaseClient).from('institute_websites' as never).select('published_config').eq('id' as never,websiteId).single();
  const publishedBeforeUnpublish=(revokedStored.data as {published_config:{content:{courses:unknown[]}}}|null)!.published_config;
  expect(publishedBeforeUnpublish.content.courses).toEqual([]);
  const currentOverview=await request(testApp).get(path).set(headers).expect(200);
  const unpublished=await request(testApp).post(`${path}/unpublish`).set(headers).send({expected_revision:currentOverview.body.data.website.draft_revision}).expect(200);
  expect(unpublished.body.data.website).toMatchObject({status:'unpublished',first_published_at:firstAt});
  const unavailable=await request(testApp).get(path).set(headers).expect(200);
  expect(unavailable.body.data.effective_availability).toMatchObject({available:false,reason:'manually_unpublished'});
  const repeated=await request(testApp).post(`${path}/unpublish`).set(headers).send({expected_revision:unpublished.body.data.website.draft_revision}).expect(200);
  expect(repeated.body.data.website.unpublished_at).toBe(unpublished.body.data.website.unpublished_at);
  const preserved=await (adminDb() as unknown as SupabaseClient).from('institute_websites' as never).select('published_config,first_published_at,unpublished_at').eq('id' as never,websiteId).single();
  expect((preserved.data as {published_config:unknown;first_published_at:string;unpublished_at:string}|null)).toMatchObject({published_config:publishedBeforeUnpublish,first_published_at:firstAt});
  const republishAfterUnpublish=await request(testApp).post(`${path}/publish`).set(headers).send({expected_revision:unpublished.body.data.website.draft_revision}).expect(200);
  expect(republishAfterUnpublish.body.data.website.status).toBe('published');
  expect(republishAfterUnpublish.body.data.website.first_published_at).toBe(firstAt);

  const unsafeDirectUpdate=await (userDb(activated.body.data.access_token as string) as unknown as SupabaseClient).from('institute_websites' as never).update({status:'draft',published_config:null} as never).eq('id' as never,websiteId);
  expect(unsafeDirectUpdate.error?.code).toBe('42501');
  expect(firstSnapshot.published_revision).toBe(1);
 });
});
