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

live('WEB-BE-05 achievements, testimonials and marketing (local Supabase)',()=>{
 const notices:ActivationNotice[]=[];const authIds:string[]=[];const instituteIds:string[]=[];
 const testApp=createApp({institutesRouter:createInstitutesRouter({auth:createAuthService({sendActivation:(notice)=>{notices.push(notice);}}),rateLimitEnabled:false})});
 afterAll(async()=>{
  for(const instituteId of instituteIds){
   await adminDb().from('institutes').update({status:'deactivated'}).eq('id',instituteId);
  }
  if(authIds.length)await adminDb().from('institute_auth').update({status:'disabled'}).in('id',authIds);
 });
 it('gates internal and external achievements and preserves consent-safe testimonial history across draft replacement',async()=>{
  const suffix=randomUUID().slice(0,8),email=`webbe05-${suffix}@example.test`,phone=`+1555${randomInt(1000000,9999999)}`;
  await request(testApp).post('/v1/institutes/register').send({first_name:'Website',last_name:'Editor',email,phone,institute_name:`Marketing ${suffix}`,city:'Boston',state:'MA'}).expect(201);
  const refs=await getRegistrationRefs(email);authIds.push(refs.authId);instituteIds.push(refs.instituteId);
  const activation=[...notices].reverse().find((notice)=>notice.authId===refs.authId)!.token;
  const activated=await request(testApp).post('/v1/institutes/activate').send({token:activation,password:'OwnerPassword123!'}).expect(200);
  const headers={Authorization:`Bearer ${activated.body.data.access_token as string}`};
  await request(testApp).post(`/v1/institutes/${refs.instituteId}/setup`).set(headers).send({}).expect(200);
  const base=`/v1/institutes/${refs.instituteId}`,websitePath=`${base}/website`;
  const website=await request(testApp).post(`${websitePath}/initialize`).set(headers).send({}).expect(201),websiteId=website.body.data.website.id as string;

  const external=await request(testApp).post(`${base}/student-achievements/external`).set(headers).send({category:'external_award',title:'National Science Prize',source_name:'National Science Council',description:'Awarded for a verified science project.',year:2025,marketing_description:'Recognition for a student-led research project.'}).expect(201);
  const externalId=external.body.data.achievement.achievement_id as string;
  expect(external.body.data.achievement.status).toBe('pending_verification');
  const eligiblePath=`${websitePath}/achievements/eligible`;
  expect((await request(testApp).get(eligiblePath).set(headers).expect(200)).body.data.achievements).toHaveLength(0);
  let current=await request(testApp).get(`${websitePath}/configuration`).set(headers).expect(200);
  const selectAchievement=(configuration:Record<string,unknown>,ids:string[])=>({...configuration,pages:(configuration.pages as Array<{type:string;sections:Array<Record<string,unknown>>}>).map((page)=>page.type==='home'?{...page,sections:page.sections.map((section)=>section.type==='achievements'?{...section,achievement_ids:ids}:section)}:page)});
  const pendingSelection=await request(testApp).put(`${websitePath}/configuration`).set(headers).send({expected_revision:current.body.data.revision,configuration:selectAchievement(current.body.data.configuration,[externalId])}).expect(400);
  expect(pendingSelection.body.error.code).toBe('INVALID_WEBSITE_ACHIEVEMENT_REFERENCE');
  await request(testApp).post(`${base}/student-achievements/${externalId}/verify`).set(headers).send({}).expect(200);
  expect((await request(testApp).get(eligiblePath).set(headers).expect(200)).body.data.achievements).toHaveLength(0);
  await request(testApp).post(`${base}/student-achievements/${externalId}/approve`).set(headers).send({}).expect(200);
  const eligible=await request(testApp).get(eligiblePath).set(headers).expect(200);
  expect(eligible.body.data.achievements).toEqual([expect.objectContaining({id:externalId,source_type:'external',category:'external_award',title:'National Science Prize'})]);
  const externalRow=await adminDb().from('student_achievements').select('source_type,ranking_entry_id,external_year,status').eq('institute_id',refs.instituteId).eq('id',externalId).single();
  expect(externalRow.data).toMatchObject({source_type:'external',ranking_entry_id:null,external_year:2025,status:'approved'});
  const unsafePhoto=await request(testApp).post(`${base}/student-achievements/${externalId}/publish`).set(headers).send({fields:['achievement_title','photo']}).expect(409);
  expect(unsafePhoto.body.error.code).toBe('PUBLIC_PHOTO_STORAGE_UNAVAILABLE');
  await request(testApp).post(`${base}/student-achievements/${externalId}/publish`).set(headers).send({fields:['achievement_title','achievement_source','achievement_year'],is_featured:true}).expect(200);
  current=await request(testApp).get(`${websitePath}/configuration`).set(headers).expect(200);
  const selected=await request(testApp).put(`${websitePath}/configuration`).set(headers).send({expected_revision:current.body.data.revision,configuration:selectAchievement(current.body.data.configuration,[externalId])}).expect(200);
  expect(selected.body.data.configuration.pages.find((page:{type:string})=>page.type==='home').sections.find((section:{type:string})=>section.type==='achievements').achievement_ids).toEqual([externalId]);

  const create=await request(testApp).post(`${websitePath}/testimonials`).set(headers).send({expected_revision:selected.body.data.revision,author_name:'A learner',author_type:'student',text:'The teachers gave me clear feedback.',course_or_designation:'Science',rating:5,photo_asset_id:null}).expect(201);
  const testimonialId=create.body.data.testimonial_id as string;
  expect(create.body.data.testimonial).toMatchObject({id:testimonialId,is_visible:false,consent_confirmed_at:null});
  const withoutConsent=await request(testApp).patch(`${websitePath}/testimonials/${testimonialId}`).set(headers).send({expected_revision:create.body.data.revision,author_name:'A learner',author_type:'student',text:'The teachers gave me clear feedback.',course_or_designation:'Science',rating:5,photo_asset_id:null,is_visible:true}).expect(409);
  expect(withoutConsent.body.error.code).toBe('WEBSITE_TESTIMONIAL_CONSENT_REQUIRED');
  const confirmed=await request(testApp).post(`${websitePath}/testimonials/${testimonialId}/consent`).set(headers).send({expected_revision:create.body.data.revision}).expect(200);
  expect(confirmed.body.data.testimonial.consent_confirmed_at).toBeTruthy();expect(confirmed.body.data.testimonial.consent_confirmed_by).toBe(refs.ownerMemberId);
  const visible=await request(testApp).patch(`${websitePath}/testimonials/${testimonialId}`).set(headers).send({expected_revision:confirmed.body.data.revision,author_name:'A learner',author_type:'student',text:'The teachers gave me clear feedback.',course_or_designation:'Science',rating:5,photo_asset_id:null,is_visible:true}).expect(200);
  expect(visible.body.data.testimonial.is_visible).toBe(true);

  const changed=await request(testApp).patch(`${websitePath}/testimonials/${testimonialId}`).set(headers).send({expected_revision:visible.body.data.revision,author_name:'A learner',author_type:'student',text:'The teachers helped me build confidence.',course_or_designation:'Science',rating:5,photo_asset_id:null,is_visible:true}).expect(200);
  expect(changed.body.data.testimonial).toMatchObject({is_visible:false,consent_confirmed_at:null});
  const changeEvent=await (adminDb() as unknown as SupabaseClient).from('website_testimonial_consent_events' as never).select('action,reason').eq('website_id',websiteId).eq('testimonial_id',testimonialId).order('event_order' as never,{ascending:false}).limit(1).single();
  expect((changeEvent.data as {action:string;reason:string|null}|null)?.action).toBe('invalidated');
  const restoreVisibility=await request(testApp).patch(`${websitePath}/testimonials/${testimonialId}`).set(headers).send({expected_revision:changed.body.data.revision,author_name:'A learner',author_type:'student',text:'The teachers helped me build confidence.',course_or_designation:'Science',rating:5,photo_asset_id:null,is_visible:true}).expect(409);
  expect(restoreVisibility.body.error.code).toBe('WEBSITE_TESTIMONIAL_CONSENT_REQUIRED');

  const renewed=await request(testApp).post(`${websitePath}/testimonials/${testimonialId}/consent`).set(headers).send({expected_revision:changed.body.data.revision}).expect(200);
  const reenabled=await request(testApp).patch(`${websitePath}/testimonials/${testimonialId}`).set(headers).send({expected_revision:renewed.body.data.revision,author_name:'A learner',author_type:'student',text:'The teachers helped me build confidence.',course_or_designation:'Science',rating:5,photo_asset_id:null,is_visible:true}).expect(200);
  current=await request(testApp).get(`${websitePath}/configuration`).set(headers).expect(200);
  const oldTestimonial=reenabled.body.data.testimonial;
  const serviceDb=adminDb() as unknown as SupabaseClient;
  await serviceDb.from('institute_websites' as never).update({status:'published',published_config:current.body.data.configuration,published_revision:current.body.data.revision,first_published_at:new Date().toISOString(),published_at:new Date().toISOString()} as never).eq('id' as never,websiteId);
  const removed=await request(testApp).delete(`${websitePath}/testimonials/${testimonialId}?expected_revision=${current.body.data.revision}`).set(headers).expect(200);
  expect(removed.body.data.configuration.testimonials).toHaveLength(0);
  const withdrawn=await request(testApp).delete(`${websitePath}/testimonials/${testimonialId}/consent`).set(headers).send({expected_revision:removed.body.data.revision,reason:'Author withdrew permission'}).expect(200);
  const latestEvent=await (adminDb() as unknown as SupabaseClient).from('website_testimonial_consent_events' as never).select('action,reason').eq('website_id',websiteId).eq('testimonial_id',testimonialId).order('event_order' as never,{ascending:false}).limit(1).single();
  expect((latestEvent.data as {action:string;reason:string|null}|null)).toMatchObject({action:'withdrawn',reason:'Author withdrew permission'});
  const published=await serviceDb.from('institute_websites' as never).select('published_config,published_revision').eq('id' as never,websiteId).single();
  expect((published.data as {published_config:{testimonials:Array<{id:string;is_visible:boolean}>}}|null)?.published_config.testimonials[0]).toMatchObject({id:testimonialId,is_visible:true});
  const oldVisible={...withdrawn.body.data.configuration,testimonials:[{...oldTestimonial,is_visible:true}]};
  const rejectedRestore=await request(testApp).put(`${websitePath}/configuration`).set(headers).send({expected_revision:withdrawn.body.data.revision,configuration:oldVisible}).expect(409);
  expect(rejectedRestore.body.error.code).toBe('WEBSITE_TESTIMONIAL_CONSENT_REQUIRED');
  const hiddenRestore=await request(testApp).put(`${websitePath}/configuration`).set(headers).send({expected_revision:withdrawn.body.data.revision,configuration:{...oldVisible,testimonials:[{...oldTestimonial,is_visible:false}]}}).expect(200);
  expect(hiddenRestore.body.data.configuration.testimonials[0]).toMatchObject({is_visible:false,consent_confirmed_at:null,consent_withdrawn_at:expect.any(String)});
  expect(hiddenRestore.body.data.revision).toBe(withdrawn.body.data.revision+1);
  const stale=await request(testApp).delete(`${websitePath}/testimonials/${testimonialId}?expected_revision=${withdrawn.body.data.revision}`).set(headers).expect(409);
  expect(stale.body.error.code).toBe('WEBSITE_DRAFT_REVISION_CONFLICT');
 });
});
