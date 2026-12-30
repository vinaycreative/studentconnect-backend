import { createHash, randomUUID } from 'node:crypto';
import sharp from 'sharp';
import type { SupabaseClient } from '@supabase/supabase-js';
import { adminDb, userDb } from '../../config/db.js';
import { AppError } from '../../middleware/error.middleware.js';
import type { WebsiteAssetType } from './website-assets.schema.js';

export const WEBSITE_MEDIA_BUCKET='website-media-private';
export const WEBSITE_MEDIA_MAX_BYTES=10*1024*1024;
export const WEBSITE_MEDIA_MAX_DIMENSION=8192;
export const WEBSITE_MEDIA_MAX_PIXELS=40_000_000;
export const WEBSITE_MEDIA_PREVIEW_TTL_SECONDS=60;
const provider='supabase-storage';
type Db=SupabaseClient;
const db=()=>adminDb() as unknown as Db;
const typeForMime={'image/jpeg':'jpeg','image/png':'png','image/webp':'webp'} as const;
export type WebsiteAssetReference={id:string;usage:'logo'|'favicon'|'hero'|'section_image'|'course_cover'|'faculty_photo'|'branch_cover'|'social_share'|'marketing'};

function filenameForUpload(filename:string,mimeType:string){
 if(!filename||filename.length>200||/[\\/\r\n\0]/.test(filename))throw new AppError(400,'INVALID_FILE_NAME','A safe image filename is required');
 const normalized=filename.normalize('NFC');
 const extension=normalized.split('.').at(-1)?.toLowerCase();
 const accepted=mimeType==='image/jpeg'?['jpg','jpeg']:mimeType==='image/png'?['png']:mimeType==='image/webp'?['webp']:[];
 if(!accepted.length||!extension||!accepted.includes(extension))throw new AppError(415,'FILE_TYPE_NOT_ALLOWED','Only matching JPEG, PNG and WebP images are supported');
 return normalized;
}

export async function processWebsiteImage(bytes:Buffer,mimeType:string){
 if(!['image/jpeg','image/png','image/webp'].includes(mimeType))throw new AppError(415,'FILE_TYPE_NOT_ALLOWED','Only JPEG, PNG and WebP images are supported');
 if(!bytes.length||bytes.length>WEBSITE_MEDIA_MAX_BYTES)throw new AppError(413,'FILE_SIZE_INVALID','Website images must be between 1 byte and 10 MiB');
 const format=typeForMime[mimeType as keyof typeof typeForMime];
 try{
  const image=sharp(bytes,{failOn:'error',limitInputPixels:WEBSITE_MEDIA_MAX_PIXELS,sequentialRead:true});
  const metadata=await image.metadata();
  if(metadata.format!==format||!metadata.width||!metadata.height)throw new AppError(415,'FILE_CONTENT_TYPE_MISMATCH','Image content does not match the declared format');
  if(metadata.width>WEBSITE_MEDIA_MAX_DIMENSION||metadata.height>WEBSITE_MEDIA_MAX_DIMENSION||metadata.width*metadata.height>WEBSITE_MEDIA_MAX_PIXELS)throw new AppError(413,'IMAGE_DIMENSIONS_EXCEEDED','Image dimensions exceed the 8192-pixel or 40-megapixel limit');
  let pipeline=sharp(bytes,{failOn:'error',limitInputPixels:WEBSITE_MEDIA_MAX_PIXELS,sequentialRead:true}).rotate().resize({width:4096,height:4096,fit:'inside',withoutEnlargement:true});
  pipeline=format==='jpeg'?pipeline.jpeg({quality:86,mozjpeg:true}):format==='png'?pipeline.png({compressionLevel:9,adaptiveFiltering:true}):pipeline.webp({quality:84,effort:4});
  const {data,info}=await pipeline.toBuffer({resolveWithObject:true});
  if(data.length>WEBSITE_MEDIA_MAX_BYTES)throw new AppError(413,'FILE_SIZE_INVALID','Optimized website image exceeds the 10 MiB storage limit');
  return{bytes:data,mimeType,checksum:createHash('sha256').update(data).digest('hex'),width:info.width,height:info.height};
 }catch(error){
  if(error instanceof AppError)throw error;
  throw new AppError(415,'INVALID_IMAGE_CONTENT','The uploaded file is not a supported, decodable raster image');
 }
}

export async function uploadWebsiteImage(input:{instituteId:string;websiteId:string;memberId:string;filename:string;mimeType:string;assetType:WebsiteAssetType;altText:string;bytes:Buffer}){
 const originalFilename=filenameForUpload(input.filename,input.mimeType);
 const processed=await processWebsiteImage(input.bytes,input.mimeType);
 if(input.assetType==='favicon'&&(processed.width!==processed.height||processed.width<16||processed.width>512))throw new AppError(400,'FAVICON_DIMENSIONS_INVALID','Favicon images must be square and between 16 and 512 pixels');
 const fileId=randomUUID(),assetId=randomUUID(),objectKey=`${input.instituteId}/${input.websiteId}/${fileId}`;
 const serviceDb=db();
 const {error:metadataError}=await serviceDb.from('shared_files').insert({id:fileId,institute_id:input.instituteId,storage_provider:provider,storage_key:objectKey,original_filename:originalFilename,mime_type:processed.mimeType,size_bytes:processed.bytes.length,checksum:processed.checksum,visibility:'private',status:'pending',uploaded_by_member_id:input.memberId,uploaded_by_student_id:null,uploaded_by_platform_auth_id:null});
 if(metadataError){
  const msg=metadataError.message??'';
  if(msg.includes('ENTITLEMENT_LIMIT_EXCEEDED'))throw new AppError(403,'ENTITLEMENT_LIMIT_EXCEEDED','File storage quota reached for this institute');
  if(msg.includes('ENTITLEMENT_DISABLED'))throw new AppError(403,'ENTITLEMENT_DISABLED','Your active subscription does not include storage.bytes.limit');
  if(msg.includes('SUBSCRIPTION_REQUIRED'))throw new AppError(403,'SUBSCRIPTION_REQUIRED','An active subscription is required to upload files');
  throw new AppError(500,'WEBSITE_ASSET_UPLOAD_FAILED','Unable to initialize website image metadata');
 }
 const storage=serviceDb.storage.from(WEBSITE_MEDIA_BUCKET);
 const {error:uploadError}=await storage.upload(objectKey,processed.bytes,{contentType:processed.mimeType,upsert:false});
 if(uploadError){await storage.remove([objectKey]);await serviceDb.from('shared_files').update({status:'failed'}).eq('id',fileId).eq('institute_id',input.instituteId);throw new AppError(502,'WEBSITE_ASSET_UPLOAD_FAILED','Unable to store website image');}
 const {data:object,error:objectError}=await storage.info(objectKey);
 if(objectError||!object||Number(object.size)!==processed.bytes.length||object.contentType!==processed.mimeType){
  await storage.remove([objectKey]);await serviceDb.from('shared_files').update({status:'failed'}).eq('id',fileId).eq('institute_id',input.instituteId);throw new AppError(502,'WEBSITE_ASSET_UPLOAD_FAILED','Stored website image could not be verified');
 }
 const {data:ready,error:readyError}=await serviceDb.from('shared_files').update({status:'available'}).eq('id',fileId).eq('institute_id',input.instituteId).eq('status','pending').select('id').maybeSingle();
 if(readyError||!ready){await storage.remove([objectKey]);await serviceDb.from('shared_files').update({status:'failed'}).eq('id',fileId).eq('institute_id',input.instituteId);throw new AppError(500,'WEBSITE_ASSET_UPLOAD_FAILED','Unable to finalize website image metadata');}
 const {data:asset,error:assetError}=await serviceDb.from('website_assets').insert({id:assetId,institute_id:input.instituteId,website_id:input.websiteId,file_id: fileId,asset_type:input.assetType,alt_text:input.altText,status:'available',created_by:input.memberId}).select('id,website_id,file_id,asset_type,alt_text,status,created_at,updated_at').single();
 if(assetError){await storage.remove([objectKey]);await serviceDb.from('shared_files').update({status:'failed'}).eq('id',fileId).eq('institute_id',input.instituteId);throw new AppError(500,'WEBSITE_ASSET_UPLOAD_FAILED','Unable to register website image');}
 return{...asset,original_filename:originalFilename,mime_type:processed.mimeType,size_bytes:processed.bytes.length,width:processed.width,height:processed.height};
}

const compatible:Record<WebsiteAssetReference['usage'],WebsiteAssetType[]>={logo:['logo','marketing'],favicon:['favicon'],hero:['hero','marketing'],section_image:['section_image','marketing'],course_cover:['course_cover','marketing'],faculty_photo:['faculty_photo','marketing'],branch_cover:['branch_cover','marketing'],social_share:['social_share','marketing'],marketing:['marketing']};
export async function assertWebsiteAssetsEligible(input:{instituteId:string;websiteId:string;references:WebsiteAssetReference[]}){
 const references=[...new Map(input.references.filter((ref)=>Boolean(ref.id)).map((ref)=>[`${ref.id}:${ref.usage}`,ref])).values()];
 if(!references.length)return;
 const ids=[...new Set(references.map((ref)=>ref.id))];
 const {data:assets,error:assetError}=await db().from('website_assets').select('id,file_id,asset_type,status,website_id,institute_id').eq('institute_id',input.instituteId).eq('website_id',input.websiteId).eq('status','available').in('id',ids);
 if(assetError)throw assetError;
 if((assets??[]).length!==ids.length)throw new AppError(400,'INVALID_WEBSITE_ASSET_REFERENCE','Asset is missing, revoked, or belongs to another website');
 const fileIds=(assets??[]).map((asset)=>asset.file_id);
 const {data:files,error:fileError}=await db().from('shared_files').select('id,storage_provider,storage_key,mime_type,size_bytes,status,visibility,deleted_at').eq('institute_id',input.instituteId).in('id',fileIds);
 if(fileError)throw fileError;
 const fileById=new Map((files??[]).map((file)=>[file.id,file]));
 const storage=db().storage.from(WEBSITE_MEDIA_BUCKET);
 for(const reference of references){
  const asset=(assets??[]).find((item)=>item.id===reference.id),file=asset?fileById.get(asset.file_id):undefined;
  if(!asset||!compatible[reference.usage].includes(asset.asset_type as WebsiteAssetType)||!file||file.storage_provider!==provider||file.status!=='available'||file.visibility!=='private'||file.deleted_at||file.storage_key!==`${input.instituteId}/${input.websiteId}/${asset.file_id}`||!['image/jpeg','image/png','image/webp'].includes(file.mime_type))throw new AppError(400,'INVALID_WEBSITE_ASSET_REFERENCE','Asset is unavailable or incompatible with this field');
  const {data:object,error:objectError}=await storage.info(file.storage_key);
  if(objectError||!object||Number(object.size)!==file.size_bytes||object.contentType!==file.mime_type)throw new AppError(400,'INVALID_WEBSITE_ASSET_REFERENCE','Asset storage object is unavailable');
 }
}

export async function previewWebsiteAsset(input:{instituteId:string;websiteId:string;assetId:string}){
 const {data:asset,error}=await db().from('website_assets').select('id,file_id,status').eq('institute_id',input.instituteId).eq('website_id',input.websiteId).eq('id',input.assetId).maybeSingle();
 if(error)throw error;if(!asset||asset.status!=='available')throw new AppError(404,'WEBSITE_ASSET_NOT_FOUND','Website asset is unavailable');
 const {data:file,error:fileError}=await db().from('shared_files').select('storage_key,original_filename,mime_type,size_bytes,status,visibility,deleted_at,storage_provider').eq('institute_id',input.instituteId).eq('id',asset.file_id).maybeSingle();
 if(fileError)throw fileError;
 if(!file||file.storage_provider!==provider||file.status!=='available'||file.visibility!=='private'||file.deleted_at||file.storage_key!==`${input.instituteId}/${input.websiteId}/${asset.file_id}`)throw new AppError(404,'WEBSITE_ASSET_NOT_FOUND','Website asset file is unavailable');
 const storage=db().storage.from(WEBSITE_MEDIA_BUCKET),{data:object,error:objectError}=await storage.info(file.storage_key);
 if(objectError||!object||Number(object.size)!==file.size_bytes||object.contentType!==file.mime_type)throw new AppError(404,'WEBSITE_ASSET_NOT_FOUND','Website asset storage object is unavailable');
 const {data:signed,error:signedError}=await storage.createSignedUrl(file.storage_key,WEBSITE_MEDIA_PREVIEW_TTL_SECONDS,{download:false});
 if(signedError||!signed?.signedUrl)throw new AppError(404,'WEBSITE_ASSET_NOT_FOUND','Website asset preview is unavailable');
 return{url:signed.signedUrl,expires_in_seconds:WEBSITE_MEDIA_PREVIEW_TTL_SECONDS};
}

export async function listWebsiteAssets(input:{instituteId:string;websiteId:string;assetType?:WebsiteAssetType;status?:'available'|'revoked';limit:number;offset:number}){
 let query=db().from('website_assets').select('id,website_id,file_id,asset_type,alt_text,status,revoked_at,created_at,updated_at',{count:'exact'}).eq('institute_id',input.instituteId).eq('website_id',input.websiteId).order('created_at',{ascending:false}).range(input.offset,input.offset+input.limit-1);
 if(input.assetType)query=query.eq('asset_type',input.assetType);query=query.eq('status',input.status??'available');
 const {data:assets,error,count}=await query;if(error)throw error;
 const fileIds=(assets??[]).map((asset)=>asset.file_id);
 const {data:files,error:fileError}=fileIds.length?await db().from('shared_files').select('id,original_filename,mime_type,size_bytes,status,visibility,deleted_at').eq('institute_id',input.instituteId).in('id',fileIds):{data:[],error:null};
 if(fileError)throw fileError;
 const byFile=new Map((files??[]).map((file)=>[file.id,file]));
 const {data:website,error:websiteError}=await db().from('institute_websites').select('draft_config,published_config').eq('institute_id',input.instituteId).eq('id',input.websiteId).maybeSingle();
 if(websiteError)throw websiteError;
 const contains=(value:unknown,id:string):boolean=>{if(value===id)return true;if(Array.isArray(value))return value.some((item)=>contains(item,id));if(value&&typeof value==='object')return Object.values(value).some((item)=>contains(item,id));return false;};
 const profileIds=(assets??[]).map((asset)=>asset.id);
 const [courses,faculty,branches]=profileIds.length?await Promise.all([
  db().from('website_courses').select('cover_asset_id').eq('website_id',input.websiteId).in('cover_asset_id',profileIds),
  db().from('website_faculty').select('photo_asset_id').eq('website_id',input.websiteId).in('photo_asset_id',profileIds),
  db().from('website_branches').select('cover_asset_id').eq('website_id',input.websiteId).in('cover_asset_id',profileIds),
 ]):[{data:[],error:null},{data:[],error:null},{data:[],error:null}];
  if(courses.error||faculty.error||branches.error)throw courses.error??faculty.error??branches.error;
  const profileRefIds=new Set<string>([
   ...(courses.data??[]).map((row)=>row.cover_asset_id),
   ...(faculty.data??[]).map((row)=>row.photo_asset_id),
   ...(branches.data??[]).map((row)=>row.cover_asset_id),
  ].filter((id):id is string=>typeof id==='string'));
  const items=(assets??[]).map((asset)=>{const file=byFile.get(asset.file_id);return{...asset,original_filename:file?.original_filename??null,mime_type:file?.mime_type??null,size_bytes:file?.size_bytes??null,draft_referenced:contains(website?.draft_config,asset.id),published_referenced:contains(website?.published_config,asset.id),profile_referenced:profileRefIds.has(asset.id)};});
 return{assets:items,pagination:{limit:input.limit,offset:input.offset,total:count??0}};
}

export async function updateWebsiteAssetMetadata(input:{token:string;websiteId:string;assetId:string;assetType?:WebsiteAssetType;altText?:string}){
 const {data,error}=await userDb(input.token).rpc('update_website_asset_metadata' as never,{p_website_id:input.websiteId,p_asset_id:input.assetId,p_asset_type:input.assetType??null,p_alt_text:input.altText??null} as never);
 if(error){
  if(error.code==='P0002')throw new AppError(404,'WEBSITE_ASSET_NOT_FOUND','Website asset was not found');
  if(error.message.includes('WEBSITE_ASSET_REVOKED'))throw new AppError(409,'WEBSITE_ASSET_REVOKED','Revoked website assets cannot be edited or restored');
  if(error.message.includes('WEBSITE_ASSET_TYPE_IN_USE'))throw new AppError(409,'WEBSITE_ASSET_TYPE_IN_USE','Asset classification cannot change while the asset is referenced');
  if(error.message.includes('WEBSITE_ASSET_PUBLISHED_ALT_TEXT_LOCKED'))throw new AppError(409,'WEBSITE_ASSET_PUBLISHED_ALT_TEXT_LOCKED','Published asset alt text stays fixed; upload a replacement for the next publication');
  if(error.code==='23503')throw new AppError(409,'WEBSITE_ASSET_REFERENCE_CONFLICT','Asset metadata conflicts with a current reference');
  if(error.code==='42501')throw new AppError(403,'PERMISSION_DENIED','Website content management permission required');
  if(error.code==='22023')throw new AppError(400,'WEBSITE_ASSET_METADATA_INVALID','Website asset metadata is invalid');
  throw error;
 }
 return data;
}

export async function removeOrRevokeWebsiteAsset(input:{token:string;websiteId:string;assetId:string;mode:'remove'|'revoke'}){
 const {data,error}=await userDb(input.token).rpc('remove_website_asset' as never,{p_website_id:input.websiteId,p_asset_id:input.assetId,p_mode:input.mode} as never);
 if(error){if(error.code==='P0002')throw new AppError(404,'WEBSITE_ASSET_NOT_FOUND','Website asset was not found');if(error.code==='23503')throw new AppError(409,'WEBSITE_ASSET_REFERENCED','Asset is referenced by website content; use mode=revoke for safety revocation');if(error.code==='42501')throw new AppError(403,'PERMISSION_DENIED','Website content management permission required');if(error.code==='22023')throw new AppError(400,'VALIDATION_ERROR','Invalid asset removal mode');throw error;}
 return data;
}

export async function cleanupIncompleteWebsiteUploads(olderThan=new Date(Date.now()-24*60*60*1000),instituteId?:string){
 let query=db().from('shared_files').select('id,institute_id,storage_key').eq('storage_provider',provider).like('storage_key','%/%/%').in('status',['pending','failed']).lt('created_at',olderThan.toISOString());
 if(instituteId)query=query.eq('institute_id',instituteId);
 const {data:files,error}=await query.limit(200);if(error)throw new AppError(500,'WEBSITE_ASSET_CLEANUP_FAILED','Unable to inspect incomplete website uploads');
 let removed=0;
 for(const file of files??[]){
  if(!file.institute_id||!file.storage_key.startsWith(`${file.institute_id}/`)||file.storage_key.split('/').length!==3)continue;
  const {data:asset,error:assetError}=await db().from('website_assets').select('id').eq('file_id',file.id).eq('institute_id',file.institute_id).maybeSingle();
  if(assetError||asset)continue;
  const {error:storageError}=await db().storage.from(WEBSITE_MEDIA_BUCKET).remove([file.storage_key]);if(storageError)continue;
  const {error:updateError}=await db().from('shared_files').update({status:'deleted',deleted_at:new Date().toISOString()}).eq('id',file.id).eq('institute_id',file.institute_id).in('status',['pending','failed']);
  if(!updateError)removed+=1;
 }
 return{inspected:files?.length??0,removed};
}
