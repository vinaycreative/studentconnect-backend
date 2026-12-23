import { Router } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { userDb } from '../../config/db.js';
import { AppError } from '../../middleware/error.middleware.js';
import { requireInstituteAuth } from '../../middleware/institute-auth.middleware.js';
import { requireInstituteContext } from '../../middleware/institute-context.middleware.js';
import { requireInstitutePermission } from '../../middleware/institute-rbac.middleware.js';
import { requireActiveSubscription, requireFeatureEntitlement } from '../../middleware/subscription.middleware.js';
import { assertWebsiteAssetsEligible, type WebsiteAssetReference } from './website-assets.service.js';

type Db=SupabaseClient;
const dbFor=(token:string):Db=>userDb(token) as unknown as Db;
const router=Router({mergeParams:true});
const auth=[requireInstituteAuth,requireInstituteContext];
const manage=[...auth,requireActiveSubscription,requireFeatureEntitlement('website.enabled'),requireInstitutePermission('website.content.manage')];
const revision=z.number().int().positive();
const text=z.string().trim().min(1).max(2000).refine((value)=>!/<\s*\/?\s*[a-z][^>]*>/i.test(value),'HTML markup is not supported');
const contentSchema=z.object({author_name:z.string().trim().min(1).max(180),author_type:z.enum(['student','parent']),text,course_or_designation:z.string().trim().max(160).nullable().default(null),rating:z.number().int().min(1).max(5).nullable().default(null),photo_asset_id:z.uuid().nullable().default(null),display_order:z.number().int().min(0).max(100000).default(0)}).strict().superRefine((value,ctx)=>{if(/<\s*\/?\s*[a-z][^>]*>/i.test(value.author_name))ctx.addIssue({code:'custom',path:['author_name'],message:'HTML markup is not supported'});});
const updateSchema=contentSchema.extend({is_visible:z.boolean().default(false)}).strict();
const mutate=async(db:Db,websiteId:string,expectedRevision:number,action:string,testimonialId:string|null,payload:Record<string,unknown>)=>{
 const {data,error}=await db.rpc('mutate_website_testimonial',{p_website_id:websiteId,p_expected_revision:expectedRevision,p_action:action,p_testimonial_id:testimonialId,p_payload:payload});
 if(error){if(error.code==='P0002')throw new AppError(404,'WEBSITE_TESTIMONIAL_NOT_FOUND','Testimonial or active consent was not found');if(error.code==='23505')throw new AppError(409,'WEBSITE_TESTIMONIAL_ID_CONFLICT','Testimonial identifier already exists');if(error.code==='40001')throw new AppError(409,'WEBSITE_DRAFT_REVISION_CONFLICT','Website draft changed; reload before saving');if(error.code==='42501')throw new AppError(409,'WEBSITE_TESTIMONIAL_CONSENT_REQUIRED','Current consent is required for visible testimonial content');if(error.code==='22023')throw new AppError(400,'WEBSITE_TESTIMONIAL_INVALID','Testimonial content or action is invalid');throw error;}
 return data;
};
const websiteFor=async(db:Db,instituteId:string)=>{const {data,error}=await db.from('institute_websites').select('id,draft_revision').eq('institute_id',instituteId).maybeSingle();if(error)throw error;if(!data)throw new AppError(404,'WEBSITE_NOT_CONFIGURED','Initialize the website first');return data;};
const validatePhoto=async(instituteId:string,websiteId:string,photoAssetId:string|null)=>{if(!photoAssetId)return;const references:WebsiteAssetReference[]=[{id:photoAssetId,usage:'marketing'}];await assertWebsiteAssetsEligible({instituteId,websiteId,references});};

router.get('/testimonials',...auth,requireInstitutePermission('website.content.read'),async(req,res)=>{
 const db=dbFor(req.instituteAuth!.accessToken),website=await websiteFor(db,req.instituteContext!.instituteId);
 const {data,error}=await db.from('institute_websites').select('draft_config,draft_revision').eq('id',website.id).single();if(error)throw error;
 const config=(data.draft_config&&typeof data.draft_config==='object'?data.draft_config:{}) as {testimonials?:unknown};
 res.json({data:{testimonials:Array.isArray(config.testimonials)?config.testimonials:[],revision:data.draft_revision}});
});

router.post('/testimonials',...manage,async(req,res)=>{
 const parsed=z.object({expected_revision:revision,...contentSchema.shape}).strict().safeParse(req.body);if(!parsed.success)throw new AppError(400,'WEBSITE_TESTIMONIAL_INVALID','Testimonial content is invalid');
 const {expected_revision,...content}=parsed.data;const instituteId=req.instituteContext!.instituteId,db=dbFor(req.instituteAuth!.accessToken),website=await websiteFor(db,instituteId);
 await validatePhoto(instituteId,website.id,content.photo_asset_id);
 const data=await mutate(db,website.id,expected_revision,'create',null,content);res.status(201).json({data});
});

router.patch('/testimonials/:testimonialId',...manage,async(req,res)=>{
 const id=z.uuid().safeParse(req.params.testimonialId),parsed=z.object({expected_revision:revision,...updateSchema.shape}).strict().safeParse(req.body);if(!id.success||!parsed.success)throw new AppError(400,'WEBSITE_TESTIMONIAL_INVALID','Testimonial content is invalid');
 const {expected_revision,...content}=parsed.data;const instituteId=req.instituteContext!.instituteId,db=dbFor(req.instituteAuth!.accessToken),website=await websiteFor(db,instituteId);
 await validatePhoto(instituteId,website.id,content.photo_asset_id);
 const data=await mutate(db,website.id,expected_revision,'update',id.data,content);res.json({data});
});

router.delete('/testimonials/:testimonialId',...manage,async(req,res)=>{
 const id=z.uuid().safeParse(req.params.testimonialId),expected=z.coerce.number().int().positive().safeParse(req.query.expected_revision);if(!id.success||!expected.success)throw new AppError(400,'VALIDATION_ERROR','Testimonial ID and expected_revision are required');
 const db=dbFor(req.instituteAuth!.accessToken),website=await websiteFor(db,req.instituteContext!.instituteId),data=await mutate(db,website.id,expected.data,'remove',id.data,{});res.json({data});
});

router.post('/testimonials/:testimonialId/consent',...auth,requireActiveSubscription,requireFeatureEntitlement('website.enabled'),requireInstitutePermission('website.consent.manage'),async(req,res)=>{
 const id=z.uuid().safeParse(req.params.testimonialId),parsed=z.object({expected_revision:revision}).strict().safeParse(req.body);if(!id.success||!parsed.success)throw new AppError(400,'VALIDATION_ERROR','A testimonial ID and expected_revision are required');
 const db=dbFor(req.instituteAuth!.accessToken),website=await websiteFor(db,req.instituteContext!.instituteId),data=await mutate(db,website.id,parsed.data.expected_revision,'confirm_consent',id.data,{});res.json({data});
});

router.delete('/testimonials/:testimonialId/consent',...auth,requireInstitutePermission('website.consent.manage'),async(req,res)=>{
 const id=z.uuid().safeParse(req.params.testimonialId),parsed=z.object({expected_revision:revision,reason:z.string().trim().min(1).max(1000)}).strict().safeParse(req.body);if(!id.success||!parsed.success)throw new AppError(400,'VALIDATION_ERROR','A testimonial ID, expected_revision and reason are required');
 const db=dbFor(req.instituteAuth!.accessToken),website=await websiteFor(db,req.instituteContext!.instituteId),data=await mutate(db,website.id,parsed.data.expected_revision,'withdraw_consent',id.data,{reason:parsed.data.reason});res.json({data});
});

export const websiteTestimonialsRouter=router;
