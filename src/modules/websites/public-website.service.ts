import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { adminDb } from '../../config/db.js';
import { AppError } from '../../middleware/error.middleware.js';
import { websiteSnapshotSchema, type WebsiteSnapshot } from './website-publication.schema.js';
import { defaultWebsiteUrl, resolveEffectivePrimaryHostname } from './website-domains.service.js';
import { WEBSITE_MEDIA_BUCKET, WEBSITE_MEDIA_MAX_BYTES } from './website-assets.service.js';
import { subscriptionsService } from '../platform/subscriptions/index.js';
import type { InstituteEntitlementSnapshot } from '../platform/subscriptions/subscriptions.types.js';

export const WEBSITE_TEMP_UNAVAILABLE_MESSAGE =
  'This website is temporarily unavailable. Please check back later or contact the institute directly for assistance.';

export const websiteTemporarilyUnavailable = () =>
  new AppError(503, 'WEBSITE_TEMPORARILY_UNAVAILABLE', WEBSITE_TEMP_UNAVAILABLE_MESSAGE);

export type EffectiveWebsiteAvailabilityState = 'available' | 'suspended' | 'unpublished' | 'unavailable';

export function deriveEffectiveWebsiteAvailability(
  website: { status: string; published_config?: unknown },
  instituteStatus: string,
  snapshot: Pick<InstituteEntitlementSnapshot, 'business_operations_enabled' | 'subscription_status' | 'access_mode' | 'entitlements'> | null,
): {
  available: boolean;
  reason: string | null;
  publication_status: string;
  effective_availability: EffectiveWebsiteAvailabilityState;
  restriction_reason: string | null;
} {
  const entitlement = Boolean(snapshot?.entitlements.some((item) => item.feature_key === 'website.enabled' && item.is_enabled));
  let reason: string | null = null;
  let effectiveAvailability: EffectiveWebsiteAvailabilityState = 'available';
  let restrictionReason: string | null = null;

  if (website.status !== 'published') {
    reason = website.status === 'unpublished' ? 'manually_unpublished' : 'not_published';
    effectiveAvailability = 'unpublished';
    restrictionReason = website.status === 'unpublished' ? 'WEBSITE_UNPUBLISHED' : 'WEBSITE_NOT_PUBLISHED';
  } else if (instituteStatus !== 'active') {
    reason = 'institute_unavailable';
    effectiveAvailability = 'unavailable';
    restrictionReason = 'INSTITUTE_UNAVAILABLE';
  } else if (!snapshot?.business_operations_enabled) {
    reason = 'subscription_unavailable';
    effectiveAvailability = snapshot?.access_mode === 'read_only' ? 'suspended' : 'unavailable';
    restrictionReason = snapshot?.access_mode === 'read_only' ? 'SUBSCRIPTION_EXPIRED' : 'SUBSCRIPTION_REQUIRED';
  } else if (!entitlement) {
    reason = 'website_entitlement_disabled';
    effectiveAvailability = 'unavailable';
    restrictionReason = 'WEBSITE_ENTITLEMENT_DISABLED';
  } else if (
    !website.published_config ||
    typeof website.published_config !== 'object' ||
    (website.published_config as { snapshot_schema_version?: unknown }).snapshot_schema_version !== 1
  ) {
    reason = 'published_snapshot_invalid';
    effectiveAvailability = 'unavailable';
    restrictionReason = 'PUBLISHED_SNAPSHOT_INVALID';
  }

  return {
    available: reason === null,
    reason,
    publication_status: website.status,
    effective_availability: effectiveAvailability,
    restriction_reason: restrictionReason,
  };
}

type Db=SupabaseClient;
type Safety={available:boolean;published_revision?:number;courses:string[];faculty:string[];branches:string[];achievements:string[];testimonials:string[];assets:string[]};
export type PublicWebsiteContext={websiteId:string;instituteId:string;slug:string;publishedRevision:number;snapshot:WebsiteSnapshot;eligible:{courses:Set<string>;faculty:Set<string>;branches:Set<string>;achievements:Set<string>;testimonials:Set<string>;assets:Set<string>};primaryHostname:string};
const publicSlug=z.string().min(3).max(63).regex(/^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$/).refine((slug)=>!new Set(['admin','api','crm','student','www','mail','support','web','app','preview']).has(slug));
const notFound=()=>new AppError(404,'WEBSITE_NOT_FOUND','Website not found');
const db=()=>adminDb() as unknown as Db;
const safeSet=(value:unknown)=>new Set(Array.isArray(value)?value.filter((item):item is string=>typeof item==='string'):[]);

async function storedEligibleAssets(websiteId:string,instituteId:string,ids:string[]):Promise<Set<string>>{
  if(!ids.length)return new Set();
  const {data:assets,error:assetError}=await db().from('website_assets').select('id,file_id,status').eq('website_id',websiteId).eq('institute_id',instituteId).eq('status','available').in('id',ids);
  if(assetError)throw assetError;
  const fileIds=(assets??[]).map((asset)=>asset.file_id);if(!fileIds.length)return new Set();
  const {data:files,error:fileError}=await db().from('shared_files').select('id,storage_provider,storage_key,mime_type,size_bytes,status,visibility,deleted_at').eq('institute_id',instituteId).in('id',fileIds);
  if(fileError)throw fileError;
  const byId=new Map((files??[]).map((file)=>[file.id,file])),storage=db().storage.from(WEBSITE_MEDIA_BUCKET),eligible=new Set<string>();
  const candidates=(assets??[]).filter((asset)=>{const file=byId.get(asset.file_id);return Boolean(file&&file.storage_provider==='supabase-storage'&&file.status==='available'&&file.visibility==='private'&&!file.deleted_at&&file.storage_key===`${instituteId}/${websiteId}/${asset.file_id}`&&['image/jpeg','image/png','image/webp'].includes(file.mime_type)&&file.size_bytes>0&&file.size_bytes<=WEBSITE_MEDIA_MAX_BYTES);});
  for(let offset=0;offset<candidates.length;offset+=10){
    const chunk=candidates.slice(offset,offset+10);
    const results=await Promise.all(chunk.map(async(asset)=>{const file=byId.get(asset.file_id)!;const {data,error}=await storage.info(file.storage_key);return{assetId:asset.id,valid:!error&&Boolean(data)&&Number(data.size)===file.size_bytes&&data.contentType===file.mime_type};}));
    for(const item of results)if(item.valid)eligible.add(item.assetId);
  }
  return eligible;
}

export async function loadPublicWebsiteContext(candidate:unknown):Promise<PublicWebsiteContext>{
  const parsedSlug=publicSlug.safeParse(candidate);if(!parsedSlug.success)throw notFound();
  const {data:website,error}=await db().from('institute_websites').select('id,institute_id,slug,status,published_config,published_revision').eq('slug',parsedSlug.data).maybeSingle();
  if(error)throw error;if(!website||website.status!=='published'||!Number.isInteger(website.published_revision))throw notFound();
  const parsedSnapshot=websiteSnapshotSchema.safeParse(website.published_config);if(!parsedSnapshot.success)throw notFound();
  const {data:safety,error:safetyError}=await db().rpc('website_public_content_safety',{p_website_id:website.id});if(safetyError)throw safetyError;
  const current=safety as Safety|null;
  if(!current?.available||current.published_revision!==website.published_revision){
    const effective=await subscriptionsService.resolveEffectiveForInstitute(website.institute_id);
    if(effective?.access_mode==='read_only')throw websiteTemporarilyUnavailable();
    throw notFound();
  }
  const assetIds=await storedEligibleAssets(website.id,website.institute_id,[...safeSet(current.assets)]);
  const primaryHostname=await resolveEffectivePrimaryHostname({websiteId:website.id,instituteId:website.institute_id,slug:website.slug});
  return{websiteId:website.id,instituteId:website.institute_id,slug:website.slug,publishedRevision:website.published_revision,snapshot:parsedSnapshot.data,eligible:{courses:safeSet(current.courses),faculty:safeSet(current.faculty),branches:safeSet(current.branches),achievements:safeSet(current.achievements),testimonials:safeSet(current.testimonials),assets:assetIds},primaryHostname};
}

export const publicAssetUrl=(slug:string,assetId:string)=>`/v1/public/websites/${encodeURIComponent(slug)}/assets/${assetId}`;
const safeAssetUrl=(context:PublicWebsiteContext,id:string|null)=>id&&context.eligible.assets.has(id)?publicAssetUrl(context.slug,id):null;
const safeAssetAlt=(context:PublicWebsiteContext,id:string|null)=>id&&context.eligible.assets.has(id)?context.snapshot.asset_references.find((item)=>item.id===id)?.alt_text??'':null;
const enabledPage=(context:PublicWebsiteContext,type:string)=>context.snapshot.pages.find((page)=>page.type===type&&page.enabled);
const eligibleCourses=(context:PublicWebsiteContext)=>context.snapshot.content.courses.filter((item)=>context.eligible.courses.has(item.id));
const eligibleFaculty=(context:PublicWebsiteContext)=>context.snapshot.content.faculty.filter((item)=>context.eligible.faculty.has(item.id));
const eligibleBranches=(context:PublicWebsiteContext)=>context.snapshot.content.branches.filter((item)=>context.eligible.branches.has(item.id));
const eligibleAchievements=(context:PublicWebsiteContext)=>context.snapshot.content.achievements.filter((item)=>context.eligible.achievements.has(item.id));
const eligibleTestimonials=(context:PublicWebsiteContext)=>context.snapshot.content.testimonials.filter((item)=>context.eligible.testimonials.has(item.id));
const branchesByProfileId=(context:PublicWebsiteContext)=>new Map(eligibleBranches(context).map((branch)=>[branch.id,branch]));
const publicHighlights=(items:unknown[])=>items.flatMap((item)=>{
  if(!item||typeof item!=='object'||Array.isArray(item))return[];const row=item as Record<string,unknown>;
  if(typeof row.title!=='string'||typeof row.description!=='string'||row.title.length>120||row.description.length>500||/<\s*\/?\s*[a-z][^>]*>/i.test(row.title)||/<\s*\/?\s*[a-z][^>]*>/i.test(row.description))return[];
  return[{title:row.title,description:row.description}];
});
const publicOpeningHours=(hours:Record<string,unknown>)=>Object.fromEntries((['monday','tuesday','wednesday','thursday','friday','saturday','sunday'] as const).flatMap((day)=>{
  const value=hours[day];if(!value||typeof value!=='object'||Array.isArray(value))return[];const row=value as Record<string,unknown>;
  if(typeof row.closed!=='boolean')return[];const validTime=(time:unknown)=>time===null||typeof time==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time);
  if(!validTime(row.open)||!validTime(row.close)||(row.closed&&(row.open!==null||row.close!==null))||(!row.closed&&(typeof row.open!=='string'||typeof row.close!=='string'||row.open>=row.close)))return[];
  return[[day,{closed:row.closed,open:row.open,close:row.close}]];
}));

export function projectPublicCourse(context:PublicWebsiteContext,item:WebsiteSnapshot['content']['courses'][number]){
  const byId=branchesByProfileId(context);const branchCodes=item.available_branch_ids.map((id)=>byId.get(id)?.code).filter((code):code is string=>Boolean(code));
  const amount=item.price_display_mode==='hidden'?null:item.display_price;
  return{slug:item.slug,name:item.name,short_description:item.short_description,duration:{value:item.duration_value,unit:item.duration_unit},description:item.description,eligibility:item.eligibility,highlights:publicHighlights(item.highlights),cover_image_url:safeAssetUrl(context,item.cover_asset_id),cover_image_alt_text:safeAssetAlt(context,item.cover_asset_id),price:{mode:item.price_display_mode,amount},available_branch_codes:branchCodes,enquiry_reference:{course_slug:item.slug,branch_codes:branchCodes},seo:resolvePublicCourseSeo(context,item)};
}
export function projectPublicFaculty(context:PublicWebsiteContext,item:WebsiteSnapshot['content']['faculty'][number]){
  return{display_name:item.display_name,designation:item.designation,qualification:item.qualification,experience_years:item.experience_years,specializations:item.specializations,biography:item.biography,photo_url:safeAssetUrl(context,item.photo_asset_id),photo_alt_text:safeAssetAlt(context,item.photo_asset_id)};
}
export function projectPublicBranch(context:PublicWebsiteContext,item:WebsiteSnapshot['content']['branches'][number]){
  return{branch_ref:item.code,name:item.name,address:item.address,city:item.city,state:item.state,postal_code:item.postal_code,description:item.description,public_phone:item.public_phone,public_email:item.public_email,whatsapp_number:item.whatsapp_number,opening_hours:publicOpeningHours(item.opening_hours),maps_url:item.maps_url,cover_image_url:safeAssetUrl(context,item.cover_asset_id),cover_image_alt_text:safeAssetAlt(context,item.cover_asset_id)};
}
export function projectPublicAchievement(item:WebsiteSnapshot['content']['achievements'][number]){
  return{category:item.category,title:item.title,achievement_source:item.achievement_source,description:item.description,year:item.year,marketing_description:item.marketing_description};
}
export function projectPublicTestimonial(item:WebsiteSnapshot['content']['testimonials'][number]){
  return{author_name:item.author_name,author_type:item.author_type,text:item.text,course_or_designation:item.course_or_designation,rating:item.rating,photo_url:null};
}
const publicContentFor=(context:PublicWebsiteContext)=>({courses:eligibleCourses(context),faculty:eligibleFaculty(context),branches:eligibleBranches(context),achievements:eligibleAchievements(context),testimonials:eligibleTestimonials(context)});

export function projectPublicSection(context:PublicWebsiteContext,section:WebsiteSnapshot['pages'][number]['sections'][number]){
  const base={type:section.type,layout:section.layout,heading:section.heading??null,description:section.description??null};
  const content=publicContentFor(context);
  switch(section.type){
    case'hero':return{...base,cta_label:section.cta_label??null,cta_action:section.cta_action??null,image_url:safeAssetUrl(context,section.image_asset_id),image_alt_text:safeAssetAlt(context,section.image_asset_id)};
    case'institute_highlights':case'why_choose_us':return{...base,items:section.items};
    case'about':return{...base,introduction:section.introduction??null,vision:section.vision??null,mission:section.mission??null,teaching_approach:section.teaching_approach??null,facilities:section.facilities??[],image_url:safeAssetUrl(context,section.image_asset_id),image_alt_text:safeAssetAlt(context,section.image_asset_id)};
    case'featured_courses':return{...base,courses:section.course_ids.map((id)=>content.courses.find((item)=>item.id===id)).filter((item):item is typeof content.courses[number]=>Boolean(item)).map((item)=>projectPublicCourse(context,item))};
    case'faculty_showcase':return{...base,faculty:section.faculty_ids.map((id)=>content.faculty.find((item)=>item.id===id)).filter((item):item is typeof content.faculty[number]=>Boolean(item)).map((item)=>projectPublicFaculty(context,item))};
    case'achievements':return{...base,achievements:section.achievement_ids.map((id)=>content.achievements.find((item)=>item.id===id)).filter((item):item is typeof content.achievements[number]=>Boolean(item)).map(projectPublicAchievement)};
    case'testimonials':return{...base,presentation:section.presentation,testimonials:content.testimonials.filter((item)=>item.is_visible).sort((a,b)=>a.display_order-b.display_order).map(projectPublicTestimonial)};
    case'branches':return{...base,branches:section.branch_ids.map((id)=>content.branches.find((item)=>item.id===id)).filter((item):item is typeof content.branches[number]=>Boolean(item)).map((item)=>projectPublicBranch(context,item))};
    case'admission_enquiry':return{...base,cta_label:section.cta_label,presentation:section.presentation};
  }
}
export function projectPublicPage(context:PublicWebsiteContext,pageType:string){
  const page=enabledPage(context,pageType);if(!page)throw new AppError(404,'PUBLIC_PAGE_NOT_FOUND','Page not found');
  const label=context.snapshot.effective_navigation.find((item)=>item.page===pageType)?.label??null;
  return{page:pageType,title:label,seo:resolvePublicPageSeo(context,pageType),sections:page.sections.filter((section)=>section.enabled).map((section)=>projectPublicSection(context,section))};
}
const pageLabels:Record<string,string>={home:'Home',about:'About',courses:'Courses',faculty:'Faculty',achievements:'Achievements',contact:'Contact'};
const routeForPage=(pageType:string)=>pageType==='home'?'/':`/${pageType}`;
const absoluteCanonical=(context:PublicWebsiteContext,path:string)=>`${defaultWebsiteUrl(context.primaryHostname)}${path}`;
const seoPlain=(value:unknown)=>typeof value==='string'&&value.trim()&&!/<\s*\/?\s*[a-z][^>]*>/i.test(value)?value.trim():null;
const seoDirective=(context:PublicWebsiteContext)=>context.snapshot.seo.indexing_enabled===false?'noindex,follow':'index,follow';
const configuredPageSeo=(context:PublicWebsiteContext,pageType:string)=>{
 const pages=context.snapshot.seo.pages as Record<string,unknown>;
 const value=pages[pageType];return value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};
};
const eligibleSeoImage=(context:PublicWebsiteContext,id:unknown)=>typeof id==='string'&&publicAssetIsEligible(context,id)?publicAssetUrl(context.slug,id):null;
function publishedGlobalDescription(context:PublicWebsiteContext):string|null{
 const configured=seoPlain(context.snapshot.seo.default_description);if(configured)return configured;
 const marketing=seoPlain(context.snapshot.footer.institute_description);if(marketing)return marketing;
 for(const type of ['about','home']){
  const page=enabledPage(context,type);if(!page)continue;
  for(const section of page.sections){if(section.type==='about'){const intro=seoPlain(section.introduction);if(intro)return intro;}const description=seoPlain(section.description);if(description)return description;}
 }
 return null;
}
export function resolveGlobalWebsiteSeo(context:PublicWebsiteContext){
 const title=seoPlain(context.snapshot.seo.default_title)??context.snapshot.branding.display_name;
 const socialImage=eligibleSeoImage(context,context.snapshot.seo.social_image_asset_id)??eligibleSeoImage(context,context.snapshot.branding.logo_asset_id);
 return{title,description:publishedGlobalDescription(context),social_image_url:socialImage,indexing_enabled:context.snapshot.seo.indexing_enabled!==false,robots:seoDirective(context),google_verification:context.snapshot.seo.google_verification??null};
}
function publishedPageDescription(context:PublicWebsiteContext,pageType:string):string|null{
 const page=enabledPage(context,pageType);if(!page)return null;
 for(const section of page.sections){
  if(section.type==='about'){const intro=seoPlain(section.introduction);if(intro)return intro;}
  const description=seoPlain(section.description);if(description)return description;
 }
 if(pageType==='courses')return eligibleCourses(context).map((course)=>seoPlain(course.short_description)).find((value):value is string=>Boolean(value))??publishedGlobalDescription(context);
 if(pageType==='achievements')return eligibleAchievements(context).map((item)=>seoPlain(item.marketing_description)).find((value):value is string=>Boolean(value))??publishedGlobalDescription(context);
 return publishedGlobalDescription(context);
}
export function resolvePublicPageSeo(context:PublicWebsiteContext,pageType:string){
 const global=resolveGlobalWebsiteSeo(context),override=configuredPageSeo(context,pageType),navigationLabel=context.snapshot.effective_navigation.find((item)=>item.page===pageType)?.label??pageLabels[pageType]??context.snapshot.branding.display_name;
 const title=seoPlain(override.title)??(pageType==='home'?global.title:`${navigationLabel} | ${context.snapshot.branding.display_name}`);
 const description=seoPlain(override.description)??publishedPageDescription(context,pageType)??global.description;
 const socialImage=eligibleSeoImage(context,override.social_image_asset_id)??global.social_image_url;
 return{title,description,canonical_url:absoluteCanonical(context,routeForPage(pageType)),social_image_url:socialImage,indexing_enabled:global.indexing_enabled,robots:global.robots};
}
export function resolvePublicCourseSeo(context:PublicWebsiteContext,item:WebsiteSnapshot['content']['courses'][number]){
 const global=resolveGlobalWebsiteSeo(context),override=item.seo&&typeof item.seo==='object'?item.seo as Record<string,unknown>:{};
 const title=seoPlain(override.title)??`${item.name} | ${context.snapshot.branding.display_name}`;
 const description=seoPlain(override.description)??seoPlain(item.short_description)??seoPlain(item.description)??global.description;
 const socialImage=eligibleSeoImage(context,override.social_image_asset_id)??eligibleSeoImage(context,item.cover_asset_id)??global.social_image_url;
 return{title,description,canonical_url:absoluteCanonical(context,`/courses/${encodeURIComponent(item.slug)}`),social_image_url:socialImage,indexing_enabled:global.indexing_enabled,robots:global.robots};
}
export function buildPublicWebsiteSitemap(context:PublicWebsiteContext){
 const global=resolveGlobalWebsiteSeo(context),urls:string[]=[],seen=new Set<string>();
 const add=(path:string)=>{const loc=absoluteCanonical(context,path);if(!seen.has(loc)){seen.add(loc);urls.push(loc);}};
 if(global.indexing_enabled){
  for(const type of ['home','about','courses','faculty','achievements','contact'])if(enabledPage(context,type))add(routeForPage(type));
  if(enabledPage(context,'courses')&&enabledPage(context,'course_details')){
   const courses=eligibleCourses(context).map((item,index)=>({item,index})).sort((a,b)=>(a.item.display_order??a.index)-(b.item.display_order??b.index)||a.index-b.index);
   for(const {item} of courses)add(`/courses/${encodeURIComponent(item.slug)}`);
  }
 }
 return{hostname:context.primaryHostname,indexing_enabled:global.indexing_enabled,urls:urls.map((loc)=>({loc}))};
}
export function projectGlobalWebsite(context:PublicWebsiteContext){
  const snapshot=context.snapshot;const pageTypes=new Set(snapshot.pages.filter((page)=>page.enabled).map((page)=>page.type));
 return{slug:context.slug,content_revision:context.publishedRevision,template:snapshot.template,branding:{display_name:snapshot.branding.display_name,logo_url:safeAssetUrl(context,snapshot.branding.logo_asset_id),logo_alt_text:safeAssetAlt(context,snapshot.branding.logo_asset_id),favicon_url:safeAssetUrl(context,snapshot.branding.favicon_asset_id),favicon_alt_text:safeAssetAlt(context,snapshot.branding.favicon_asset_id)},appearance:snapshot.appearance,header:snapshot.header,navigation:snapshot.effective_navigation.filter((item)=>pageTypes.has(item.page)),footer:snapshot.footer,contact:snapshot.contact,lead_generation:snapshot.lead_generation,privacy:snapshot.privacy,seo:resolveGlobalWebsiteSeo(context),effective_primary_hostname:context.primaryHostname,effective_primary_url:defaultWebsiteUrl(context.primaryHostname)};
}
export function listPublicCourses(context:PublicWebsiteContext,query:{limit:number;offset:number;search?:string;branchCode?:string}){
  if(!enabledPage(context,'courses'))throw new AppError(404,'PUBLIC_PAGE_NOT_FOUND','Page not found');
  const search=query.search?.trim().toLowerCase();const branchRef=query.branchCode?.trim().toLowerCase();
  const all=eligibleCourses(context).map((item,index)=>({item,index})).filter(({item})=>{
    const branches=projectPublicCourse(context,item).available_branch_codes;
    return(!search||`${item.name} ${item.short_description} ${item.description}`.toLowerCase().includes(search))&&(!branchRef||branches.some((code)=>code.toLowerCase()===branchRef));
  }).sort((a,b)=>(a.item.display_order??a.index)-(b.item.display_order??b.index)||a.index-b.index).map(({item})=>item);
  const start=query.offset;return{items:all.slice(start,start+query.limit).map((item)=>projectPublicCourse(context,item)),pagination:{limit:query.limit,offset:start,total:all.length,has_more:start+query.limit<all.length}};
}
export function getPublicCourse(context:PublicWebsiteContext,courseSlug:string){
  if(!enabledPage(context,'courses')||!enabledPage(context,'course_details'))throw new AppError(404,'PUBLIC_PAGE_NOT_FOUND','Page not found');
  const item=eligibleCourses(context).find((course)=>course.slug===courseSlug);if(!item)throw new AppError(404,'PUBLIC_COURSE_NOT_FOUND','Course not found');
  return projectPublicCourse(context,item);
}
export function publicAssetIsEligible(context:PublicWebsiteContext,assetId:string){return context.eligible.assets.has(assetId);}
