import { Router } from 'express';
import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { adminDb } from '../../config/db.js';
import { AppError } from '../../middleware/error.middleware.js';
import { rateLimit } from '../../middleware/rate-limit.middleware.js';
import { enquiriesService } from '../students/enquiries/enquiries.service.js';
import { subscriptionsService } from '../platform/subscriptions/index.js';
import { websitePublicEnquirySchema } from './website-enquiries.schema.js';
import { defaultWebsiteHostname, normalizeHostname } from './website-domains.service.js';
import { courseSlugSchema } from './website-profiles.schema.js';
import { WEBSITE_MEDIA_BUCKET, WEBSITE_MEDIA_MAX_BYTES } from './website-assets.service.js';
import { buildPublicWebsiteSitemap, loadPublicWebsiteContext, getPublicCourse, listPublicCourses, projectGlobalWebsite, projectPublicPage, publicAssetIsEligible } from './public-website.service.js';

type Db=SupabaseClient;
const db=()=>adminDb() as unknown as Db;
const pageSchema=z.enum(['home','about','courses','faculty','achievements','contact']);
const courseListSchema=z.object({limit:z.coerce.number().int().min(1).max(50).default(20),offset:z.coerce.number().int().min(0).max(100000).default(0),search:z.string().trim().max(100).optional(),branch_code:z.string().trim().min(2).max(40).optional()}).strict();
const requestLimit=rateLimit({windowMs:60_000,max:120,getKey:(req)=>`public-website:${req.ip??'unknown'}`});
const mediaLimit=rateLimit({windowMs:60_000,max:60,getKey:(req)=>`public-website-media:${req.ip??'unknown'}`});
const enquiryIpLimit=rateLimit({windowMs:60_000,max:30,getKey:(req)=>`website-enquiry-ip:${req.ip??'unknown'}`});
const enquirySiteLimit=rateLimit({windowMs:60_000,max:15,getKey:(req)=>`website-enquiry:${req.ip??'unknown'}:${String(req.params.slug??'').toLowerCase()}`});
const setNoStore=(res:{set:(name:string,value:string)=>unknown})=>{res.set('Cache-Control','no-store, max-age=0');res.set('Pragma','no-cache');};
const publicNotFound=()=>new AppError(404,'PUBLIC_ASSET_NOT_FOUND','Published image not found');
const hasControlChars=(value:string)=>[...value].some((character)=>{const code=character.charCodeAt(0);return code<32||code===127;});

const safeLandingPath=(value:string|undefined):string|null=>{
  if(!value)return null;
  if(!value.startsWith('/')||value.startsWith('//')||value.includes('?')||value.includes('#')||value.includes('\\')||hasControlChars(value))throw new AppError(400,'VALIDATION_ERROR','Invalid landing path');
  const parsed=new URL(value,'https://studentconnect.invalid');
  if(parsed.origin!=='https://studentconnect.invalid'||parsed.search||parsed.hash)return null;
  return parsed.pathname;
};
const safeReferrer=(value:string|undefined):string|null=>{
  if(!value)return null;
  let parsed:URL;try{parsed=new URL(value);}catch{throw new AppError(400,'VALIDATION_ERROR','Invalid referrer URL');}
  if(!['http:','https:'].includes(parsed.protocol)||parsed.username||parsed.password)throw new AppError(400,'VALIDATION_ERROR','Invalid referrer URL');
  return `${parsed.origin}${parsed.pathname}`.slice(0,1000);
};
async function validateAttributionHostname(hostname:string|undefined,context:Awaited<ReturnType<typeof loadPublicWebsiteContext>>):Promise<string|null>{
  if(!hostname)return null;
  let normalized:string;try{normalized=normalizeHostname(hostname,{allowReserved:true,allowLocalDevelopmentHost:true}).hostname;}catch{throw new AppError(400,'INVALID_WEBSITE_HOSTNAME','Hostname is not valid for this website');}
  if(normalized===defaultWebsiteHostname(context.slug))return normalized;
  const {data:domain,error}=await db().from('website_domains').select('hostname,status,ownership_verified_at,routing_verified_at,ssl_ready_at').eq('website_id',context.websiteId).eq('hostname',normalized).eq('status','active').maybeSingle();
  if(error)throw error;
  if(!domain||!domain.ownership_verified_at||!domain.routing_verified_at||!domain.ssl_ready_at)throw new AppError(400,'INVALID_WEBSITE_HOSTNAME','Hostname is not valid for this website');
  const effective=await subscriptionsService.resolveEffectiveForInstitute(context.instituteId);
  if(!effective?.business_operations_enabled||!effective.entitlements.some((item)=>item.feature_key==='website.custom_domain'&&item.is_enabled))throw new AppError(400,'INVALID_WEBSITE_HOSTNAME','Hostname is not valid for this website');
  return normalized;
}

export const publicWebsiteContentRouter=Router();
publicWebsiteContentRouter.get('/:slug',requestLimit,async(req,res)=>{
  setNoStore(res);const context=await loadPublicWebsiteContext(req.params.slug);res.json({data:projectGlobalWebsite(context)});
});
publicWebsiteContentRouter.get('/:slug/sitemap',requestLimit,async(req,res)=>{
  setNoStore(res);const context=await loadPublicWebsiteContext(req.params.slug);res.json({data:buildPublicWebsiteSitemap(context)});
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

publicWebsiteContentRouter.post('/:slug/enquiries',enquiryIpLimit,enquirySiteLimit,async(req,res)=>{
  setNoStore(res);
  const body=(req.body??{}) as Record<string,unknown>;
  const headerKey=req.header('idempotency-key')?.trim();
  const parsed=websitePublicEnquirySchema.safeParse({...body,...(body.idempotency_key===undefined&&headerKey?{idempotency_key:headerKey}:{})});
  if(!parsed.success)throw new AppError(400,'VALIDATION_ERROR','Provide valid enquiry details and consent');
  if(parsed.data.honeypot?.trim())throw new AppError(400,'SPAM_DETECTED','Submission rejected');
  if(Buffer.byteLength(JSON.stringify(body),'utf8')>32*1024)throw new AppError(413,'PAYLOAD_TOO_LARGE','Request payload exceeds allowed size');
  const context=await loadPublicWebsiteContext(req.params.slug);
  if(!context.snapshot.lead_generation.enabled)throw new AppError(404,'PUBLIC_ENQUIRY_UNAVAILABLE','Enquiry form is unavailable');
  if(!context.snapshot.privacy.sections.length)throw new AppError(503,'PUBLIC_ENQUIRY_UNAVAILABLE','Enquiry form is temporarily unavailable');
  const attribution=parsed.data.attribution;
  const hostname=await validateAttributionHostname(attribution?.hostname,context);
  const policyReference=`sha256:${createHash('sha256').update(JSON.stringify(context.snapshot.privacy)).digest('hex')}`;
  const result=await enquiriesService.submitWebsitePublic({
    website_slug:context.slug,published_revision:context.publishedRevision,student_name:parsed.data.student_name,phone:parsed.data.phone,email:parsed.data.email,
    course_slug:parsed.data.course_slug,branch_ref:parsed.data.branch_ref,message:parsed.data.message,
    privacy_policy_reference:policyReference,idempotency_key:parsed.data.idempotency_key,
    attribution:{hostname,landing_path:safeLandingPath(attribution?.landing_path),referrer:safeReferrer(attribution?.referrer),utm_source:attribution?.utm_source??null,utm_medium:attribution?.utm_medium??null,utm_campaign:attribution?.utm_campaign??null,utm_content:attribution?.utm_content??null,utm_term:attribution?.utm_term??null},
  });
  res.status(result.replayed?200:201).json({data:{accepted:true,message:result.message,replayed:result.replayed}});
});
