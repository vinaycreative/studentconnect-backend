import express, { Router, type Request } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { userDb } from '../../config/db.js';
import { AppError } from '../../middleware/error.middleware.js';
import { requireInstituteAuth } from '../../middleware/institute-auth.middleware.js';
import { requireInstituteContext } from '../../middleware/institute-context.middleware.js';
import { requireInstitutePermission } from '../../middleware/institute-rbac.middleware.js';
import { requireActiveSubscription, requireFeatureEntitlement } from '../../middleware/subscription.middleware.js';
import { subscriptionsService } from '../platform/subscriptions/index.js';
import { websiteAssetDeleteQuerySchema, websiteAssetListQuerySchema, websiteAssetMetadataSchema, websiteAssetUploadMetadataSchema } from './website-assets.schema.js';
import { listWebsiteAssets, previewWebsiteAsset, removeOrRevokeWebsiteAsset, updateWebsiteAssetMetadata, uploadWebsiteImage, WEBSITE_MEDIA_MAX_BYTES } from './website-assets.service.js';

type Db=SupabaseClient;
const dbFor=(token:string):Db=>userDb(token) as unknown as Db;
const router=Router({mergeParams:true});
const auth=[requireInstituteAuth,requireInstituteContext];
const read=[...auth,requireInstitutePermission('website.content.read')];
const manage=[...auth,requireActiveSubscription,requireFeatureEntitlement('website.enabled'),requireInstitutePermission('website.content.manage')];
const assetId=z.uuid();
const websiteFor=async(db:Db,instituteId:string)=>{const {data,error}=await db.from('institute_websites').select('id').eq('institute_id',instituteId).maybeSingle();if(error)throw error;if(!data)throw new AppError(404,'WEBSITE_NOT_CONFIGURED','Initialize the website first');return data.id as string;};
const header=(req:Request,name:string)=>{const value=req.header(name);return typeof value==='string'?value:undefined;};
const filename=(req:Request)=>{const value=header(req,'x-file-name');if(!value||value.length>200||/[\\/\r\n\0]/.test(value))throw new AppError(400,'INVALID_FILE_NAME','A safe x-file-name header is required');return value;};

router.get('/assets',...read,async(req,res)=>{
 const query=websiteAssetListQuerySchema.safeParse(req.query);if(!query.success)throw new AppError(400,'VALIDATION_ERROR','Invalid website asset filters');
 const instituteId=req.instituteContext!.instituteId,websiteId=await websiteFor(dbFor(req.instituteAuth!.accessToken),instituteId);
 res.json({data:await listWebsiteAssets({instituteId,websiteId,assetType:query.data.asset_type,status:query.data.status,limit:query.data.limit,offset:query.data.offset})});
});

router.post('/assets',...manage,express.raw({type:'application/octet-stream',limit:WEBSITE_MEDIA_MAX_BYTES}),async(req,res)=>{
 const metadata=websiteAssetUploadMetadataSchema.safeParse({asset_type:header(req,'x-website-asset-type'),alt_text:header(req,'x-website-alt-text')??''});
 if(!metadata.success)throw new AppError(400,'WEBSITE_ASSET_METADATA_INVALID','Asset type or alt text is invalid');
 const contentType=(header(req,'x-file-mime-type')??'').trim().toLowerCase();if(!['image/jpeg','image/png','image/webp'].includes(contentType))throw new AppError(415,'FILE_TYPE_NOT_ALLOWED','Only JPEG, PNG and WebP images are supported');
 if(!Buffer.isBuffer(req.body))throw new AppError(415,'FILE_BODY_REQUIRED','Send image bytes as application/octet-stream');
 const instituteId=req.instituteContext!.instituteId,websiteId=await websiteFor(dbFor(req.instituteAuth!.accessToken),instituteId);
 const asset=await uploadWebsiteImage({instituteId,websiteId,memberId:req.instituteContext!.memberId,filename:filename(req),mimeType:contentType,assetType:metadata.data.asset_type,altText:metadata.data.alt_text,bytes:req.body});
 res.status(201).json({data:{asset}});
});

router.patch('/assets/:assetId',...manage,async(req,res)=>{
 const id=assetId.safeParse(req.params.assetId),parsed=websiteAssetMetadataSchema.safeParse(req.body);if(!id.success||!parsed.success)throw new AppError(400,'VALIDATION_ERROR','Invalid asset ID or metadata');
 const instituteId=req.instituteContext!.instituteId,websiteId=await websiteFor(dbFor(req.instituteAuth!.accessToken),instituteId);
 const asset=await updateWebsiteAssetMetadata({token:req.instituteAuth!.accessToken,websiteId,assetId:id.data,assetType:parsed.data.asset_type,altText:parsed.data.alt_text});res.json({data:asset});
});

router.get('/assets/:assetId/preview',...read,async(req,res)=>{
 const id=assetId.safeParse(req.params.assetId);if(!id.success)throw new AppError(400,'VALIDATION_ERROR','Invalid asset ID');
 const instituteId=req.instituteContext!.instituteId,websiteId=await websiteFor(dbFor(req.instituteAuth!.accessToken),instituteId);
 res.json({data:await previewWebsiteAsset({instituteId,websiteId,assetId:id.data})});
});

router.delete('/assets/:assetId',...auth,requireInstitutePermission('website.content.manage'),async(req,res)=>{
 const id=assetId.safeParse(req.params.assetId),query=websiteAssetDeleteQuerySchema.safeParse(req.query);if(!id.success||!query.success)throw new AppError(400,'VALIDATION_ERROR','Invalid asset ID or removal mode');
 const instituteId=req.instituteContext!.instituteId;
 if(query.data.mode==='remove'){
  if(req.instituteContext!.instituteStatus!=='active')throw new AppError(403,'INSTITUTE_UNAVAILABLE','Only active institutes can manage website assets');
  if(!await subscriptionsService.hasActiveSubscriptionForInstitute(instituteId))throw new AppError(403,'SUBSCRIPTION_REQUIRED','An active subscription is required to remove website assets');
  await subscriptionsService.assertInstituteFeatureEnabled(instituteId,'website.enabled');
 }
 const websiteId=await websiteFor(dbFor(req.instituteAuth!.accessToken),instituteId);
 res.json({data:await removeOrRevokeWebsiteAsset({token:req.instituteAuth!.accessToken,websiteId,assetId:id.data,mode:query.data.mode})});
});

export const websiteAssetsRouter=router;
