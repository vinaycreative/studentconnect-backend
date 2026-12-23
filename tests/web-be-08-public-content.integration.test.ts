import { randomInt, randomUUID } from 'node:crypto';
import sharp from 'sharp';
import type { SupabaseClient } from '@supabase/supabase-js';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { type ActivationNotice, createAuthService } from '../src/modules/auth/institute/index.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import { WEBSITE_MEDIA_BUCKET } from '../src/modules/websites/website-assets.service.js';
import { getRegistrationRefs } from './helpers/registration.js';

const enabled=Boolean(env.SUPABASE_URL&&env.SUPABASE_PUBLISHABLE_KEY&&(env.SUPABASE_SECRET_KEY||env.SUPABASE_SERVICE_ROLE_KEY)&&env.SUPABASE_JWT_SECRET);
const live=enabled?describe:describe.skip;

live('WEB-BE-08 public website content (local Supabase and Storage)',()=>{
  const notices:ActivationNotice[]=[];const authIds:string[]=[];const instituteIds:string[]=[];
  const testApp=createApp({institutesRouter:createInstitutesRouter({auth:createAuthService({sendActivation:(notice)=>{notices.push(notice);}})})});
  afterAll(async()=>{
    const service=adminDb() as unknown as SupabaseClient;
    for(const instituteId of instituteIds){
      const {data:files}=await service.from('shared_files').select('id,storage_key').eq('institute_id',instituteId).eq('storage_provider','supabase-storage');
      const keys=(files??[]).map((file)=>file.storage_key).filter((key)=>key.startsWith(`${instituteId}/`));if(keys.length)await service.storage.from(WEBSITE_MEDIA_BUCKET).remove(keys);
      await service.from('website_courses' as never).delete().eq('institute_id',instituteId);
      await service.from('website_assets' as never).delete().eq('institute_id',instituteId);
      await service.from('shared_files').delete().eq('institute_id',instituteId).eq('storage_provider','supabase-storage');
      await service.from('institutes').update({status:'deactivated'}).eq('id',instituteId);
    }
    if(authIds.length)await adminDb().from('institute_auth').update({status:'disabled'}).in('id',authIds);
  });
  it('serves only published projections, controlled media, and current safety-filtered content',async()=>{
    const suffix=randomUUID().slice(0,8),email=`webbe08-${suffix}@example.test`,phone=`+1555${randomInt(1000000,9999999)}`;
    await request(testApp).post('/v1/institutes/register').send({first_name:'Website',last_name:'Publisher',email,phone,institute_name:`Public ${suffix}`,city:'Boston',state:'MA'}).expect(201);
    const refs=await getRegistrationRefs(email);authIds.push(refs.authId);instituteIds.push(refs.instituteId);
    const activation=notices.find((notice)=>notice.authId===refs.authId)!.token;
    const activated=await request(testApp).post('/v1/institutes/activate').send({token:activation,password:'OwnerPassword123!'}).expect(200);
    const headers={Authorization:`Bearer ${activated.body.data.access_token as string}`},base=`/v1/institutes/${refs.instituteId}`;
    await request(testApp).post(`${base}/setup`).set(headers).send({}).expect(200);
    const initialized=await request(testApp).post(`${base}/website/initialize`).set(headers).send({}).expect(201);
    const websiteId=initialized.body.data.website.id as string,slug=initialized.body.data.website.slug as string;
    const operational=await request(testApp).post(`${base}/courses`).set(headers).send({name:`Public Course ${suffix}`,base_fee:9876,branch_availability_type:'all'}).expect(201);
    const operationalCourseId=operational.body.data.course.id as string;
    const profile=await request(testApp).put(`${base}/website/courses/${operationalCourseId}`).set(headers).send({short_description:'Published course summary',description:'Published marketing details',eligibility:'Open entry',highlights:[{title:'Small classes',description:'Individual support'}],cover_asset_id:null,price_display_mode:'hidden',display_price:null,seo:{title:'Published course'},is_visible:true,display_order:4}).expect(200);
    const courseProfileId=profile.body.data.id as string;
    await request(testApp).post(`${base}/professors`).set(headers).send({member_id:refs.ownerMemberId,qualifications:'MSc',teaching_experience_months:24}).expect(201);
    const professors=await request(testApp).get(`${base}/professors`).set(headers).expect(200),professorId=professors.body.data.professors[0].id as string;
    const image=await sharp({create:{width:48,height:32,channels:3,background:'#527799'}}).png().toBuffer();
    const upload=await request(testApp).post(`${base}/website/assets`).set(headers).set('Content-Type','application/octet-stream').set('x-file-name','hero.png').set('x-file-mime-type','image/png').set('x-website-asset-type','marketing').set('x-website-alt-text','Public hero image').send(image).expect(201);
    const assetId=upload.body.data.asset.id as string;
    const otherEmail=`webbe08-other-${suffix}@example.test`,otherPhone=`+1555${randomInt(1000000,9999999)}`;
    await request(testApp).post('/v1/institutes/register').send({first_name:'Other',last_name:'Tenant',email:otherEmail,phone:otherPhone,institute_name:`Other ${suffix}`,city:'Boston',state:'MA'}).expect(201);
    const otherRefs=await getRegistrationRefs(otherEmail);authIds.push(otherRefs.authId);instituteIds.push(otherRefs.instituteId);
    const otherActivation=notices.find((notice)=>notice.authId===otherRefs.authId)!.token;
    const otherActivated=await request(testApp).post('/v1/institutes/activate').send({token:otherActivation,password:'OwnerPassword123!'}).expect(200);
    const otherHeaders={Authorization:`Bearer ${otherActivated.body.data.access_token as string}`},otherBase=`/v1/institutes/${otherRefs.instituteId}`;
    await request(testApp).post(`${otherBase}/setup`).set(otherHeaders).send({}).expect(200);
    await request(testApp).post(`${otherBase}/website/initialize`).set(otherHeaders).send({}).expect(201);
    const otherAsset=await request(testApp).post(`${otherBase}/website/assets`).set(otherHeaders).set('Content-Type','application/octet-stream').set('x-file-name','other.png').set('x-file-mime-type','image/png').set('x-website-asset-type','marketing').set('x-website-alt-text','Other tenant image').send(image).expect(201);
    await request(testApp).get(`/v1/public/websites/${slug}/assets/${otherAsset.body.data.asset.id as string}`).expect(404);
    const facultyProfile=await request(testApp).put(`${base}/website/faculty/${professorId}`).set(headers).send({display_name:'Public Faculty',designation:'Professor',qualification:'MSc',experience_years:2,specializations:['Math'],biography:'Published biography',photo_asset_id:assetId,is_visible:true,display_order:0,consent_action:'confirm'}).expect(200);
    const facultyProfileId=facultyProfile.body.data.id as string;
    const configuration=await request(testApp).get(`${base}/website/configuration`).set(headers).expect(200);
    const selected={...configuration.body.data.configuration,pages:configuration.body.data.configuration.pages.map((page:{type:string;sections:unknown[]})=>page.type==='home'?{...page,sections:page.sections.map((section:unknown)=>{const current=section as {type:string;image_asset_id?:string|null;course_ids?:string[]};if(current.type==='hero')return{...current,image_asset_id:assetId};if(current.type==='featured_courses')return{...current,course_ids:[courseProfileId]};return section;})}:page.type==='faculty'?{...page,sections:[{type:'faculty_showcase',enabled:true,layout:'cards',faculty_ids:[facultyProfileId]}]}:page)};
    const saved=await request(testApp).put(`${base}/website/configuration`).set(headers).send({expected_revision:configuration.body.data.revision,configuration:selected}).expect(200);
    await request(testApp).post(`${base}/website/publish`).set(headers).send({expected_revision:saved.body.data.revision}).expect(200);

    const global=await request(testApp).get(`/v1/public/websites/${slug}`).expect(200);
    expect(global.body.data).toMatchObject({slug,template:'modern',branding:{display_name:`Public ${suffix}`},content_revision:saved.body.data.revision,effective_primary_hostname:`${slug}.${env.WEBSITE_BASE_DOMAIN}`});
    expect(JSON.stringify(global.body)).not.toContain(refs.instituteId);expect(JSON.stringify(global.body)).not.toContain(websiteId);expect(JSON.stringify(global.body)).not.toContain(operationalCourseId);
    const home=await request(testApp).get(`/v1/public/websites/${slug}/pages/home`).expect(200);
    const hero=home.body.data.sections.find((section:{type:string})=>section.type==='hero');expect(hero.image_url).toBe(`/v1/public/websites/${slug}/assets/${assetId}`);
    const featured=home.body.data.sections.find((section:{type:string})=>section.type==='featured_courses');expect(featured.courses[0]).toMatchObject({slug:profile.body.data.slug,name:`Public Course ${suffix}`,price:{mode:'hidden',amount:null}});expect(featured.courses[0]).not.toHaveProperty('id');expect(JSON.stringify(featured.courses[0])).not.toContain('9876');
    const catalogue=await request(testApp).get(`/v1/public/websites/${slug}/courses?limit=1`).expect(200);expect(catalogue.body.data.pagination.total).toBe(1);expect(catalogue.body.data.items[0].slug).toBe(profile.body.data.slug);
    expect((await request(testApp).get(`/v1/public/websites/${slug}/courses/${profile.body.data.slug}`).expect(200)).body.data.course).toMatchObject({name:`Public Course ${suffix}`,price:{mode:'hidden',amount:null}});
    const facultyPage=await request(testApp).get(`/v1/public/websites/${slug}/pages/faculty`).expect(200);expect(facultyPage.body.data.sections[0].faculty[0]).toMatchObject({display_name:'Public Faculty',photo_url:`/v1/public/websites/${slug}/assets/${assetId}`});
    await request(testApp).get(`/v1/public/websites/${slug}/pages/contact`).expect(200);
    await request(testApp).get(`/v1/public/websites/${slug}/pages/not-a-page`).expect(404);
    const media=await request(testApp).get(hero.image_url).expect(200);expect(media.headers['content-type']).toContain('image/png');expect(media.headers['cache-control']).toContain('no-store');expect(Number(media.headers['content-length'])).toBeGreaterThan(0);if(Buffer.isBuffer(media.body))expect(media.body.length).toBe(Number(media.headers['content-length']));

    const edited={...selected,branding:{...selected.branding,display_name:'Unpublished Draft Name'}};
    const draft=await request(testApp).put(`${base}/website/configuration`).set(headers).send({expected_revision:saved.body.data.revision,configuration:edited}).expect(200);
    expect((await request(testApp).get(`/v1/public/websites/${slug}`).expect(200)).body.data.branding.display_name).toBe(`Public ${suffix}`);
    await request(testApp).post(`${base}/website/publish`).set(headers).send({expected_revision:draft.body.data.revision}).expect(200);
    expect((await request(testApp).get(`/v1/public/websites/${slug}`).expect(200)).body.data.branding.display_name).toBe('Unpublished Draft Name');

    await request(testApp).post(`${base}/website/revocations`).set(headers).send({target_type:'course_profile',target_id:courseProfileId,reason:'Safety test'}).expect(200);
    expect((await request(testApp).get(`/v1/public/websites/${slug}/courses`).expect(200)).body.data.pagination.total).toBe(0);
    await request(testApp).get(`/v1/public/websites/${slug}/courses/${profile.body.data.slug}`).expect(404);
    await request(testApp).delete(`${base}/website/faculty/${professorId}/consent`).set(headers).expect(200);
    expect((await request(testApp).get(`/v1/public/websites/${slug}/pages/faculty`).expect(200)).body.data.sections[0].faculty).toEqual([]);
    await request(testApp).get(`/v1/public/websites/${slug}/assets/${assetId}`).expect(404);
    expect((await request(testApp).get(`/v1/public/websites/${slug}/pages/home`).expect(200)).body.data.sections.find((section:{type:string})=>section.type==='hero').image_url).toBeNull();
    await request(testApp).delete(`${base}/website/assets/${assetId}?mode=revoke`).set(headers).expect(200);
    await request(testApp).get(`/v1/public/websites/${slug}/assets/${assetId}`).expect(404);
    const afterAssetRevoke=await request(testApp).get(`/v1/public/websites/${slug}/pages/home`).expect(200);expect(afterAssetRevoke.body.data.sections.find((section:{type:string})=>section.type==='hero').image_url).toBeNull();
    const current=await request(testApp).get(`${base}/website/configuration`).set(headers).expect(200);
    const contactDisabled={...current.body.data.configuration,navigation:current.body.data.configuration.navigation.map((item:{page:string;visible:boolean})=>item.page==='contact'?{...item,visible:false}:item),pages:current.body.data.configuration.pages.map((page:{type:string;enabled:boolean;sections:unknown[]})=>page.type==='contact'?{...page,enabled:false}:{...page,sections:[]})};
    const disableSaved=await request(testApp).put(`${base}/website/configuration`).set(headers).send({expected_revision:current.body.data.revision,configuration:contactDisabled}).expect(200);
    await request(testApp).post(`${base}/website/publish`).set(headers).send({expected_revision:disableSaved.body.data.revision}).expect(200);
    await request(testApp).get(`/v1/public/websites/${slug}/pages/contact`).expect(404);
    const latest=await request(testApp).get(`${base}/website/configuration`).set(headers).expect(200);
    await request(testApp).post(`${base}/website/unpublish`).set(headers).send({expected_revision:latest.body.data.revision}).expect(200);
    await request(testApp).get(`/v1/public/websites/${slug}`).expect(404);
  });
});
