import { Router, type Response } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { adminDb, userDb } from '../../config/db.js';
import { AppError } from '../../middleware/error.middleware.js';
import { requireInstituteAuth } from '../../middleware/institute-auth.middleware.js';
import { requireInstituteContext } from '../../middleware/institute-context.middleware.js';
import { requireInstitutePermission } from '../../middleware/institute-rbac.middleware.js';
import { requireActiveSubscription, requireFeatureEntitlement, requireReadOnlyOrActiveSubscription } from '../../middleware/subscription.middleware.js';
import { subscriptionsService } from '../platform/subscriptions/index.js';
import { previewWebsiteAsset } from './website-assets.service.js';
import { composeWebsiteSnapshot } from './website-composition.service.js';
import { websiteRevocationSchema } from './website-publication.schema.js';

type Db=SupabaseClient;
const dbFor=(token:string):Db=>userDb(token) as unknown as Db;
const router=Router({mergeParams:true});
const auth=[requireInstituteAuth,requireInstituteContext];
const revisionSchema=z.object({expected_revision:z.number().int().positive()}).strict();
const setPrivateHeaders=(res:Response)=>{res.set('Cache-Control','private, no-store, max-age=0');res.set('Pragma','no-cache');res.set('X-Robots-Tag','noindex, nofollow, noarchive');};
const websiteFor=async(token:string,instituteId:string)=>{
 const db=dbFor(token);const [{data:website,error:websiteError},{data:institute,error:instituteError}]=await Promise.all([
  db.from('institute_websites').select('id,institute_id,slug,draft_config,published_config,draft_revision,status,published_revision,first_published_at,published_at,unpublished_at').eq('institute_id',instituteId).maybeSingle(),
  db.from('institutes').select('id,name,description,branding,email,phone,address,city,state,postal_code,country_code,status').eq('id',instituteId).maybeSingle(),
 ]);
 if(websiteError)throw websiteError;if(instituteError)throw instituteError;
 if(!website)throw new AppError(404,'WEBSITE_NOT_CONFIGURED','Initialize the website first');
 if(!institute)throw new AppError(404,'INSTITUTE_NOT_FOUND','Institute not found');
 return{website,institute,db};
};
const mapRpcError=(error:{code?:string;message?:string}):never=>{
 if(error.code==='P0002')throw new AppError(404,'WEBSITE_NOT_CONFIGURED','Website or revocation target was not found');
 if(error.code==='40001')throw new AppError(409,'WEBSITE_DRAFT_REVISION_CONFLICT','Website content changed; reload and retry the operation');
 if(error.message?.includes('WEBSITE_NOT_PUBLISHED'))throw new AppError(409,'WEBSITE_NOT_PUBLISHED','A draft website cannot be unpublished');
 if(error.message?.includes('WEBSITE_PUBLICATION_ACTOR_INVALID'))throw new AppError(403,'PERMISSION_DENIED','An active institute member is required');
 if(error.message?.includes('WEBSITE_ENTITLEMENT_UNAVAILABLE'))throw new AppError(403,'WEBSITE_ENTITLEMENT_UNAVAILABLE','An active subscription with the website entitlement is required');
 if(error.message?.includes('WEBSITE_ACHIEVEMENT_BECAME_INELIGIBLE'))throw new AppError(409,'WEBSITE_ACHIEVEMENT_BECAME_INELIGIBLE','A selected achievement became unavailable during publication');
 if(error.message?.includes('WEBSITE_TESTIMONIAL_BECAME_INELIGIBLE'))throw new AppError(409,'WEBSITE_TESTIMONIAL_BECAME_INELIGIBLE','A selected testimonial became unavailable during publication');
 if(error.message?.includes('WEBSITE_CONTENT_REVOKED')||error.message?.includes('BECAME_INELIGIBLE'))throw new AppError(409,'WEBSITE_CONTENT_BECAME_INELIGIBLE','Selected content or media became unavailable during publication');
 if(error.message?.includes('WEBSITE_PROFILE_BECAME_INELIGIBLE'))throw new AppError(409,'WEBSITE_PROFILE_BECAME_INELIGIBLE','A selected profile became unavailable during publication');
 if(error.message?.includes('WEBSITE_SNAPSHOT_INVALID'))throw new AppError(400,'WEBSITE_SNAPSHOT_INVALID','The composed website snapshot did not pass database validation');
 if(error.message?.includes('WEBSITE_REVOCATION_INVALID'))throw new AppError(400,'WEBSITE_REVOCATION_INVALID','Revocation request is invalid');
 throw error;
};
const effectiveAvailability=(website:{status:string;published_config:unknown},instituteStatus:string,snapshot:{business_operations_enabled:boolean;subscription_status:string;entitlements:Array<{feature_key:string;is_enabled:boolean}>}|null)=>{
 const entitlement=Boolean(snapshot?.entitlements.some((item)=>item.feature_key==='website.enabled'&&item.is_enabled));
 let reason:string|null=null;
 if(website.status!=='published')reason=website.status==='unpublished'?'manually_unpublished':'not_published';
 else if(instituteStatus!=='active')reason='institute_unavailable';
 else if(!snapshot?.business_operations_enabled)reason='subscription_unavailable';
 else if(!entitlement)reason='website_entitlement_disabled';
 else if(!website.published_config||typeof website.published_config!=='object'||(website.published_config as {snapshot_schema_version?:unknown}).snapshot_schema_version!==1)reason='published_snapshot_invalid';
 return{available:reason===null,reason};
};

router.get('/preview',...auth,requireInstitutePermission('website.read'),requireInstitutePermission('website.preview'),requireInstitutePermission('website.content.read'),requireReadOnlyOrActiveSubscription,async(req,res)=>{
 setPrivateHeaders(res);
 const {website,institute}=await websiteFor(req.instituteAuth!.accessToken,req.instituteContext!.instituteId);
 const composed=await composeWebsiteSnapshot({token:req.instituteAuth!.accessToken,website:website as never,institute:institute as unknown as Record<string,unknown>,preview:true});
 const assetPreviews:Record<string,{url:string;expires_in_seconds:number}>={};
 for(const asset of composed.snapshot.asset_references){try{assetPreviews[asset.id]=await previewWebsiteAsset({instituteId:req.instituteContext!.instituteId,websiteId:website.id,assetId:asset.id});}catch{/* A concurrent revoke is reported as suppressed and never returned as a URL. */}}
 const entitlement=await subscriptionsService.resolveEffectiveForInstitute(req.instituteContext!.instituteId);
 const availability=effectiveAvailability(website as never,institute.status as string,entitlement as never);
 res.json({data:{website:{id:website.id,slug:website.slug,status:website.status},draft_revision:website.draft_revision,snapshot:composed.snapshot,
  validation:{can_publish:composed.errors.length===0&&institute.status==='active'&&Boolean(entitlement?.business_operations_enabled&&entitlement.entitlements.some((item)=>item.feature_key==='website.enabled'&&item.is_enabled)),errors:composed.errors,warnings:composed.warnings,suppressed:composed.suppressed},effective_availability:availability,asset_previews:assetPreviews}});
});

router.post('/publish',...auth,requireInstitutePermission('website.read'),requireInstitutePermission('website.publish'),requireInstitutePermission('website.content.read'),requireActiveSubscription,requireFeatureEntitlement('website.enabled'),async(req,res)=>{
 const parsed=revisionSchema.safeParse(req.body);if(!parsed.success)throw new AppError(400,'VALIDATION_ERROR','expected_revision is required');
 const {website,institute}=await websiteFor(req.instituteAuth!.accessToken,req.instituteContext!.instituteId);
 if(website.draft_revision!==parsed.data.expected_revision)throw new AppError(409,'WEBSITE_DRAFT_REVISION_CONFLICT','Website content changed; reload before publishing');
 if(institute.status!=='active')throw new AppError(403,'INSTITUTE_UNAVAILABLE','Only active institutes can publish a website');
 const composed=await composeWebsiteSnapshot({token:req.instituteAuth!.accessToken,website:website as never,institute:institute as unknown as Record<string,unknown>,preview:false});
 if(composed.errors.length){res.status(409).json({error:{code:'WEBSITE_PUBLICATION_BLOCKED',message:'Fix blocking website validation issues before publishing',details:composed.errors},data:{warnings:composed.warnings,suppressed:composed.suppressed}});return;}
 const db=adminDb() as unknown as Db;
 const {data,error}=await db.rpc('publish_website' as never,{p_website_id:website.id,p_expected_draft_revision:parsed.data.expected_revision,p_snapshot:composed.snapshot,p_actor_member_id:req.instituteContext!.memberId} as never);
 if(error)mapRpcError(error);
 res.json({data:{website:data,validation:{warnings:composed.warnings,suppressed:composed.suppressed}}});
});

router.post('/unpublish',...auth,requireInstitutePermission('website.read'),requireInstitutePermission('website.unpublish'),async(req,res)=>{
 const parsed=revisionSchema.safeParse(req.body);if(!parsed.success)throw new AppError(400,'VALIDATION_ERROR','expected_revision is required');
 const {website}=await websiteFor(req.instituteAuth!.accessToken,req.instituteContext!.instituteId);
 const db=adminDb() as unknown as Db;const {data,error}=await db.rpc('unpublish_website' as never,{p_website_id:website.id,p_expected_draft_revision:parsed.data.expected_revision,p_actor_member_id:req.instituteContext!.memberId} as never);
 if(error)mapRpcError(error);res.json({data:{website:data}});
});

router.post('/revocations',...auth,requireInstitutePermission('website.read'),requireInstitutePermission('website.content.revoke'),async(req,res)=>{
 const parsed=websiteRevocationSchema.safeParse(req.body);if(!parsed.success)throw new AppError(400,'WEBSITE_REVOCATION_INVALID','Provide a supported target, identifier and reason');
 const {website}=await websiteFor(req.instituteAuth!.accessToken,req.instituteContext!.instituteId);const db=adminDb() as unknown as Db;
 const result=parsed.data.target_type==='asset'
  ?await db.rpc('revoke_website_asset_safety' as never,{p_website_id:website.id,p_asset_id:parsed.data.target_id,p_actor_member_id:req.instituteContext!.memberId} as never)
  :await db.rpc('revoke_website_content' as never,{p_website_id:website.id,p_target_type:parsed.data.target_type,p_target_id:parsed.data.target_id,p_reason:parsed.data.reason,p_actor_member_id:req.instituteContext!.memberId} as never);
 if(result.error)mapRpcError(result.error);res.json({data:result.data});
});

export const websitePublicationRouter=router;
