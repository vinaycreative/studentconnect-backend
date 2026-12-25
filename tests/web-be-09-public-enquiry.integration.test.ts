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

live('WEB-BE-09 website public enquiries (local Supabase)',()=>{
  const notices:ActivationNotice[]=[];const authIds:string[]=[];const instituteIds:string[]=[];
  const testApp=createApp({institutesRouter:createInstitutesRouter({auth:createAuthService({sendActivation:(notice)=>{notices.push(notice);}})})});
  afterAll(async()=>{
    const service=adminDb() as unknown as SupabaseClient;
    for(const instituteId of instituteIds){
      await service.from('institutes').update({status:'deactivated'}).eq('id',instituteId);
    }
    if(authIds.length)await adminDb().from('institute_auth').update({status:'disabled'}).in('id',authIds);
  });
  it('accepts consented published selections through the existing enquiry domain and blocks legacy lifecycle bypasses',async()=>{
    const suffix=randomUUID().slice(0,8),email=`webbe09-${suffix}@example.test`,phone=`+1555${randomInt(1000000,9999999)}`;
    await request(testApp).post('/v1/institutes/register').send({first_name:'Website',last_name:'Publisher',email,phone,institute_name:`Public ${suffix}`,city:'Boston',state:'MA'}).expect(201);
    const refs=await getRegistrationRefs(email);authIds.push(refs.authId);instituteIds.push(refs.instituteId);
    const activation=notices.find((notice)=>notice.authId===refs.authId)!.token;
    const activated=await request(testApp).post('/v1/institutes/activate').send({token:activation,password:'OwnerPassword123!'}).expect(200);
    const headers={Authorization:`Bearer ${activated.body.data.access_token as string}`},base=`/v1/institutes/${refs.instituteId}`;
    await request(testApp).post(`${base}/setup`).set(headers).send({}).expect(200);
    const website=await request(testApp).post(`${base}/website/initialize`).set(headers).send({}).expect(201);
    const slug=website.body.data.website.slug as string;
    const course=await request(testApp).post(`${base}/courses`).set(headers).send({name:`Public Course ${suffix}`,base_fee:999,branch_availability_type:'all'}).expect(201);
    const operationalCourseId=course.body.data.course.id as string;
    const courseProfile=await request(testApp).put(`${base}/website/courses/${operationalCourseId}`).set(headers).send({short_description:'Public summary',description:'Course details',eligibility:'Open entry',highlights:[],cover_asset_id:null,price_display_mode:'hidden',display_price:null,seo:{},is_visible:true,display_order:0}).expect(200);
    const courseProfileId=courseProfile.body.data.id as string;
    const branchRow=await (adminDb() as unknown as SupabaseClient).from('institute_branches').select('id,code').eq('institute_id',refs.instituteId).eq('id',refs.mainBranchId).single();
    expect(branchRow.error).toBeNull();
    const branchProfile=await request(testApp).put(`${base}/website/branches/${refs.mainBranchId}`).set(headers).send({description:'Public branch',public_phone:null,public_email:null,whatsapp_number:null,opening_hours:{},maps_url:null,cover_asset_id:null,is_visible:true,display_order:0}).expect(200);
    const branchCode=branchRow.data!.code as string;
    const config=await request(testApp).get(`${base}/website/configuration`).set(headers).expect(200);
    const configuration={...config.body.data.configuration,privacy:{policy_mode:'institute_managed',sections:[{heading:'Privacy notice',body:'We will use these details to respond to your admission enquiry.'}]},lead_generation:{...config.body.data.configuration.lead_generation,enabled:true,success_message:'Thanks. We will be in touch.',floating_whatsapp_enabled:true,mobile_call_enabled:true,email_enabled:true},pages:config.body.data.configuration.pages.map((page:{type:string;sections:unknown[]})=>page.type==='home'?{...page,sections:page.sections.map((section:unknown)=>{const value=section as {type:string;course_ids?:string[];branch_ids?:string[]};if(value.type==='featured_courses')return{...value,course_ids:[courseProfileId]};if(value.type==='branches')return{...value,branch_ids:[branchProfile.body.data.id as string]};return section;})}:page)};
    const saved=await request(testApp).put(`${base}/website/configuration`).set(headers).send({expected_revision:config.body.data.revision,configuration}).expect(200);
    await request(testApp).post(`${base}/website/publish`).set(headers).send({expected_revision:saved.body.data.revision}).expect(200);
    const coursePublic=await request(testApp).get(`/v1/public/websites/${slug}/courses`).expect(200);
    expect(coursePublic.body.data.items[0].enquiry_reference.course_slug).toBe(courseProfile.body.data.slug);
    const home=await request(testApp).get(`/v1/public/websites/${slug}/pages/home`).expect(200);
    const publicBranch=home.body.data.sections.find((section:{type:string})=>section.type==='branches').branches[0];
    expect(publicBranch.branch_ref).toBe(branchCode);
    const payload={student_name:'Public Enquiry Student',phone:'+14155550123',email:'student@example.test',course_slug:courseProfile.body.data.slug,branch_ref:branchCode,message:'Please contact me about the course.',consent:{contact_allowed:true,privacy_acknowledged:true},attribution:{hostname:`${slug}.${env.WEBSITE_BASE_DOMAIN}`,landing_path:`/courses/${courseProfile.body.data.slug}`,referrer:'https://search.example/path?q=private#fragment',utm_source:'search',utm_medium:'cpc',utm_campaign:`campaign-${suffix}`,utm_content:'hero',utm_term:'course'},idempotency_key:`webbe09-${suffix}-key`};
    await request(testApp).post(`/v1/public/websites/${slug}/enquiries`).send({...payload,attribution:{...payload.attribution,landing_path:`/courses/${courseProfile.body.data.slug}?email=secret@example.test`}}).expect(400);
    const accepted=await request(testApp).post(`/v1/public/websites/${slug}/enquiries`).send(payload).expect(201);
    expect(accepted.body.data).toEqual({accepted:true,message:'Thanks. We will be in touch.',replayed:false});
    expect(JSON.stringify(accepted.body)).not.toContain(refs.instituteId);expect(JSON.stringify(accepted.body)).not.toContain('Public Enquiry Student');
    const replay=await request(testApp).post(`/v1/public/websites/${slug}/enquiries`).send(payload).expect(200);expect(replay.body.data.replayed).toBe(true);
    const replayWithChangedAttribution=await request(testApp).post(`/v1/public/websites/${slug}/enquiries`).send({...payload,attribution:{...payload.attribution,utm_campaign:'later-campaign'}}).expect(200);expect(replayWithChangedAttribution.body.data.replayed).toBe(true);
    await request(testApp).post(`/v1/public/websites/${slug}/enquiries`).send({...payload,student_name:'Different Person'}).expect(409);
    await request(testApp).post(`/v1/public/websites/${slug}/enquiries`).send({...payload,consent:{contact_allowed:false,privacy_acknowledged:true}}).expect(400);
    await request(testApp).post(`/v1/public/websites/${slug}/enquiries`).send({...payload,branch_ref:'BR-999999'}).expect(400);
    await request(testApp).post(`/v1/public/websites/${slug}/enquiries`).send({...payload,course_slug:'hidden-course'}).expect(400);
    await request(testApp).post(`/v1/public/websites/${slug}/enquiries`).send({...payload,attribution:{...payload.attribution,hostname:'other.example.org'}}).expect(400);

    const crm=await request(testApp).get(`${base}/enquiries?source=website`).set(headers).expect(200);
    expect(crm.body.data.enquiries).toHaveLength(1);
    const crmEnquiry=crm.body.data.enquiries[0];expect(crmEnquiry).toMatchObject({source:'website',course_ids:[operationalCourseId],website_attribution:{hostname:`${slug}.${env.WEBSITE_BASE_DOMAIN}`,landing_path:`/courses/${courseProfile.body.data.slug}`,referrer:'https://search.example/path',utm_source:'search',utm_medium:'cpc',utm_campaign:`campaign-${suffix}`}});
    expect(crmEnquiry).not.toHaveProperty('contact_consent_at');expect(crmEnquiry).not.toHaveProperty('privacy_acknowledged_at');
    const stored=await (adminDb() as unknown as SupabaseClient).from('student_enquiries').select('website_id,website_attribution,contact_consent_at,privacy_acknowledged_at,privacy_policy_reference').eq('institute_id',refs.instituteId).eq('id',crmEnquiry.id).single();
    expect(stored.error).toBeNull();expect(stored.data?.website_id).toBe(website.body.data.website.id);expect(stored.data?.contact_consent_at).toBeTruthy();expect(stored.data?.privacy_acknowledged_at).toBeTruthy();expect(stored.data?.privacy_policy_reference).toMatch(/^sha256:[a-f0-9]{64}$/);
    await request(testApp).post(`${base}/enquiries/${crmEnquiry.id}/followups`).set(headers).send({member_id:refs.ownerMemberId,interaction_type:'call',notes:'Website enquiry response',status:'completed',completed_at:new Date().toISOString()}).expect(201);
    const admission=await request(testApp).post(`${base}/admissions`).set(headers).send({course_id:operationalCourseId,branch_id:refs.mainBranchId,enquiry_id:crmEnquiry.id,idempotency_key:`website-admission-${suffix}`}).expect(201);
    expect(admission.body.data).toMatchObject({student_id:expect.any(String),fee_agreement_id:expect.any(String),enrollment:{course_id:operationalCourseId,branch_id:refs.mainBranchId}});
    const admittedEnrollment=await request(testApp).get(`${base}/enrollments/${admission.body.data.enrollment.id as string}`).set(headers).expect(200);
    expect(admittedEnrollment.body.data.enrollment).toMatchObject({student_id:admission.body.data.student_id,course_id:operationalCourseId,branch_id:refs.mainBranchId,fee_agreement_id:admission.body.data.fee_agreement_id});

    const latest=await request(testApp).get(`${base}/website/configuration`).set(headers).expect(200);
    const disabled={...latest.body.data.configuration,lead_generation:{...latest.body.data.configuration.lead_generation,enabled:false}};
    const disabledSaved=await request(testApp).put(`${base}/website/configuration`).set(headers).send({expected_revision:latest.body.data.revision,configuration:disabled}).expect(200);
    await request(testApp).post(`${base}/website/publish`).set(headers).send({expected_revision:disabledSaved.body.data.revision}).expect(200);
    await request(testApp).post(`/v1/public/websites/${slug}/enquiries`).send(payload).expect(404);
    await request(testApp).post(`/v1/public/institutes/${refs.instituteId}/enquiries`).send({student_name:'Legacy Website Student',phone:'+14155550125'}).expect(404);
  });
});
