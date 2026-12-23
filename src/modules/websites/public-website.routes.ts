import { Router } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { adminDb } from '../../config/db.js';
import { AppError } from '../../middleware/error.middleware.js';
import { rateLimit } from '../../middleware/rate-limit.middleware.js';
import { courseSlugSchema } from './website-profiles.schema.js';
import { WEBSITE_MEDIA_BUCKET, WEBSITE_MEDIA_MAX_BYTES } from './website-assets.service.js';
import { loadPublicWebsiteContext, getPublicCourse, listPublicCourses, projectGlobalWebsite, projectPublicPage, publicAssetIsEligible } from './public-website.service.js';

type Db=SupabaseClient;
const db=()=>adminDb() as unknown as Db;
const pageSchema=z.enum(['home','about','courses','faculty','achievements','contact']);
const courseListSchema=z.object({limit:z.coerce.number().int().min(1).max(50).default(20),offset:z.coerce.number().int().min(0).max(100000).default(0),search:z.string().trim().max(100).optional(),branch_code:z.string().trim().min(2).max(40).optional()}).strict();
const requestLimit=rateLimit({windowMs:60_000,max:120,getKey:(req)=>`public-website:${req.ip??'unknown'}`});
const mediaLimit=rateLimit({windowMs:60_000,max:60,getKey:(req)=>`public-website-media:${req.ip??'unknown'}`});
const setNoStore=(res:{set:(name:string,value:string)=>unknown})=>{res.set('Cache-Control','no-store, max-age=0');res.set('Pragma','no-cache');};
const publicNotFound=()=>new AppError(404,'PUBLIC_ASSET_NOT_FOUND','Published image not found');

export const publicWebsiteContentRouter=Router();
publicWebsiteContentRouter.get('/:slug',requestLimit,async(req,res)=>{
  setNoStore(res);const context=await loadPublicWebsiteContext(req.params.slug);res.json({data:projectGlobalWebsite(context)});
});
publicWebsiteContentRouter.get('/:slug/pages/:page',requestLimit,async(req,res)=>{
  setNoStore(res);const parsed=pageSchema.safeParse(req.params.page);if(!parsed.success)throw new AppError(404,'PUBLIC_PAGE_NOT_FOUND','Page not found');
  const context=await loadPublicWebsiteContext(req.params.slug);res.json({data:projectPublicPage(context,parsed.data)});
});
publicWebsiteContentRouter.get('/:slug/courses',requestLimit,async(req,res)=>{
  setNoStore(res);const parsed=courseListSchema.safeParse(req.query);if(!parsed.success)throw new AppError(400,'VALIDATION_ERROR','Invalid public course filters');
  const context=await loadPublicWebsiteContext(req.params.slug);res.json({data:listPublicCourses(context,{limit:parsed.data.limit,offset:parsed.data.offset,search:parsed.data.search,branchCode:parsed.data.branch_code})});
});
publicWebsiteContentRouter.get('/:slug/courses/:courseSlug',requestLimit,async(req,res)=>{
  setNoStore(res);const parsed=courseSlugSchema.safeParse(req.params.courseSlug);if(!parsed.success)throw new AppError(404,'PUBLIC_COURSE_NOT_FOUND','Course not found');
  const context=await loadPublicWebsiteContext(req.params.slug);res.json({data:{course:getPublicCourse(context,parsed.data)}});
});
publicWebsiteContentRouter.get('/:slug/assets/:assetId',mediaLimit,async(req,res)=>{
  setNoStore(res);res.set('X-Content-Type-Options','nosniff');res.set('Content-Disposition','inline');res.set('X-Robots-Tag','noindex, nofollow');
  const id=z.uuid().safeParse(req.params.assetId);if(!id.success)throw publicNotFound();
  const context=await loadPublicWebsiteContext(req.params.slug);if(!publicAssetIsEligible(context,id.data))throw publicNotFound();
  const {data:asset,error:assetError}=await db().from('website_assets').select('id,file_id,institute_id,website_id,status').eq('id',id.data).eq('website_id',context.websiteId).eq('institute_id',context.instituteId).eq('status','available').maybeSingle();
  if(assetError)throw assetError;if(!asset)throw publicNotFound();
  const {data:file,error:fileError}=await db().from('shared_files').select('storage_provider,storage_key,mime_type,size_bytes,status,visibility,deleted_at').eq('id',asset.file_id).eq('institute_id',context.instituteId).maybeSingle();
  if(fileError)throw fileError;
  if(!file||file.storage_provider!=='supabase-storage'||file.status!=='available'||file.visibility!=='private'||file.deleted_at||file.storage_key!==`${context.instituteId}/${context.websiteId}/${asset.file_id}`||!['image/jpeg','image/png','image/webp'].includes(file.mime_type)||file.size_bytes<1||file.size_bytes>WEBSITE_MEDIA_MAX_BYTES)throw publicNotFound();
  const {data:blob,error:storageError}=await db().storage.from(WEBSITE_MEDIA_BUCKET).download(file.storage_key);
  if(storageError||!blob||blob.size!==file.size_bytes||(blob.type&&blob.type!==file.mime_type))throw publicNotFound();
  const bytes=Buffer.from(await blob.arrayBuffer());if(bytes.length!==file.size_bytes)throw publicNotFound();
  const latest=await loadPublicWebsiteContext(req.params.slug);if(latest.publishedRevision!==context.publishedRevision||!publicAssetIsEligible(latest,id.data))throw publicNotFound();
  res.set('Content-Type',file.mime_type);res.set('Content-Length',String(bytes.length));res.end(bytes);
});
