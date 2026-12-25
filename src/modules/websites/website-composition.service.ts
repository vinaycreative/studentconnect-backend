import type { SupabaseClient } from '@supabase/supabase-js';
import { adminDb, userDb } from '../../config/db.js';
import { normalizeWebsiteConfiguration, websiteConfigurationSchema } from './website-configuration.schema.js';
import { websiteBranchProfileSchema, websiteCourseProfileSchema, websiteFacultyProfileSchema } from './website-profiles.schema.js';
import { assertWebsiteAssetsEligible, type WebsiteAssetReference } from './website-assets.service.js';
import { websiteSnapshotSchema, type WebsitePublicationMessage, type WebsiteSnapshot } from './website-publication.schema.js';

type Db=SupabaseClient;
type Website={id:string;institute_id:string;slug:string;draft_config:unknown;draft_revision:number;status:string;published_revision:number|null;first_published_at:string|null;published_at:string|null;unpublished_at:string|null};
type Profile=Record<string,unknown>&{id:string;is_visible:boolean;display_order:number};
type ProfileRow=Record<string,unknown>;
type ContentIssue=WebsitePublicationMessage;
type AssetUse=WebsiteAssetReference;

const rows=<T extends ProfileRow>(value:unknown):T[]=>Array.isArray(value)?value as T[]:[];
const unique=(values:string[])=>[...new Set(values)];
const arrayRefs=(config:Record<string,unknown>,sectionType:string,key:string):string[]=>{
 const pages=Array.isArray(config.pages)?config.pages:[];
 return unique(pages.flatMap((page)=>{
  if(!page||typeof page!=='object'||!Array.isArray((page as Record<string,unknown>).sections))return[];
  return ((page as Record<string,unknown>).sections as unknown[]).flatMap((section)=>section&&typeof section==='object'&&(section as Record<string,unknown>).type===sectionType&&Array.isArray((section as Record<string,unknown>)[key])?((section as Record<string,unknown>)[key] as unknown[]).filter((id):id is string=>typeof id==='string'):[]);
 }));
};
const addIssue=(list:ContentIssue[],code:string,path:string,message:string)=>list.push({code,path,message});
const asText=(value:unknown)=>typeof value==='string'?value:'';
const hasMarkup=(value:unknown):boolean=>typeof value==='string'?/<\s*\/?\s*[a-z][^>]*>/i.test(value):Array.isArray(value)?value.some(hasMarkup):Boolean(value&&typeof value==='object'&&Object.values(value).some(hasMarkup));
const sanitizeMarkup=(value:unknown,path:string,errors:ContentIssue[]):unknown=>{
 if(typeof value==='string'&&/<\s*\/?\s*[a-z][^>]*>/i.test(value)){addIssue(errors,'UNSAFE_MARKUP',path,'HTML markup is not supported and was removed from the preview rendering.');return'';}
 if(Array.isArray(value))return value.map((item,index)=>sanitizeMarkup(item,`${path}.${index}`,errors));
 if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,item])=>[key,sanitizeMarkup(item,`${path}.${key}`,errors)]));
 return value;
};
const asNumberOrNull=(value:unknown)=>{if(typeof value==='number'&&Number.isFinite(value))return value;if(typeof value==='string'&&value.trim()&&Number.isFinite(Number(value)))return Number(value);return null;};

async function query<T extends ProfileRow=ProfileRow>(db:Db,table:string,columns:string,websiteId:string,ids:string[],sourceColumn?:string):Promise<T[]>{
 if(!ids.length)return[];
 const {data,error}=await db.from(table).select(columns).eq('website_id',websiteId).in(sourceColumn??'id',ids);
 if(error)throw error;
 return rows<T>(data);
}

async function isAssetEligible(instituteId:string,websiteId:string,reference:AssetUse):Promise<boolean>{
 try{await assertWebsiteAssetsEligible({instituteId,websiteId,references:[reference]});return true;}catch{return false;}
}

/** Builds the shared, sanitized rendering snapshot used by draft preview and publication. */
export async function composeWebsiteSnapshot(input:{token?:string;db?:Db;website:Website;institute:ProfileRow;preview:boolean}):Promise<{snapshot:WebsiteSnapshot;errors:ContentIssue[];warnings:ContentIssue[];suppressed:ContentIssue[];configuration_valid:boolean}>{
 const {website,institute}=input,db=input.db??(input.token?userDb(input.token) as unknown as Db:undefined),errors:ContentIssue[]=[],warnings:ContentIssue[]=[],suppressed:ContentIssue[]=[];
 if(!db)throw new Error('A scoped database client is required to compose a website snapshot');
 const serviceDb=adminDb() as unknown as Db;
 const {data:revocationRows,error:revocationError}=await serviceDb.from('website_content_revocations' as never).select('target_type,target_id').eq('website_id',website.id);
 if(revocationError)throw revocationError;
 const revocations=new Set(rows<ProfileRow>(revocationRows).map((item)=>`${String(item.target_type)}:${String(item.target_id)}`));
 (website as Website&{_revocations:Set<string>})._revocations=revocations;
 const parsed=websiteConfigurationSchema.safeParse(website.draft_config);
 const config=parsed.success?parsed.data:normalizeWebsiteConfiguration(website.draft_config,institute as never);
 if(!parsed.success)addIssue(errors,'WEBSITE_CONFIGURATION_INVALID','configuration','The draft configuration does not match the supported schema. Preview uses the current compatible normalized rendering where possible.');
 const rawConfig=config as unknown as Record<string,unknown>;
 const selectedCourseIds=arrayRefs(rawConfig,'featured_courses','course_ids');
 const selectedFacultyIds=arrayRefs(rawConfig,'faculty_showcase','faculty_ids');
 const selectedBranchIds=arrayRefs(rawConfig,'branches','branch_ids');
 const selectedAchievementIds=arrayRefs(rawConfig,'achievements','achievement_ids');

 const [courseProfiles,facultyProfiles,branchProfiles]=await Promise.all([
  query<Profile>(db,'website_courses','id,course_id,slug,short_description,description,eligibility,highlights,cover_asset_id,price_display_mode,display_price,seo,is_visible,display_order',website.id,selectedCourseIds),
  query<Profile>(db,'website_faculty','id,professor_id,display_name,designation,qualification,experience_years,specializations,biography,photo_asset_id,consent_confirmed_at,consent_withdrawn_at,removed_at,is_visible,display_order',website.id,selectedFacultyIds),
  query<Profile>(db,'website_branches','id,branch_id,description,public_phone,public_email,whatsapp_number,opening_hours,maps_url,cover_asset_id,is_visible,display_order',website.id,selectedBranchIds),
 ]);
 const courseById=new Map(courseProfiles.map((item)=>[item.id,item])),facultyById=new Map(facultyProfiles.map((item)=>[item.id,item])),branchById=new Map(branchProfiles.map((item)=>[item.id,item]));
 const [operationalCourses,operationalFaculty,operationalBranches]=await Promise.all([
  selectedCourseIds.length?db.from('academic_courses').select('id,name,duration_value,duration_unit,status,branch_availability_type').eq('institute_id',website.institute_id).in('id',courseProfiles.map((item)=>String(item.course_id))):Promise.resolve({data:[],error:null}),
  selectedFacultyIds.length?db.from('institute_professors').select('id,status').eq('institute_id',website.institute_id).in('id',facultyProfiles.map((item)=>String(item.professor_id))):Promise.resolve({data:[],error:null}),
  selectedBranchIds.length?db.from('institute_branches').select('id,code,name,address,city,state,postal_code,status').eq('institute_id',website.institute_id).in('id',branchProfiles.map((item)=>String(item.branch_id))):Promise.resolve({data:[],error:null}),
 ]);
 if(operationalCourses.error||operationalFaculty.error||operationalBranches.error)throw operationalCourses.error??operationalFaculty.error??operationalBranches.error;
 const courseSources=new Map(rows<ProfileRow>(operationalCourses.data).map((item)=>[String(item.id),item]));
 const facultySources=new Map(rows<ProfileRow>(operationalFaculty.data).map((item)=>[String(item.id),item]));
 const branchSources=new Map(rows<ProfileRow>(operationalBranches.data).map((item)=>[String(item.id),item]));

 const allowedBranches=new Set<string>();
 const branches:WebsiteSnapshot['content']['branches']=[];
 for(const id of selectedBranchIds){
  const profile=branchById.get(id),source=profile?branchSources.get(String(profile.branch_id)):undefined;
  if(!profile||!source||source.status!=='active'||!profile.is_visible||privateSuppressed(input.website, 'branch_profile', id)){
   addIssue(suppressed,'WEBSITE_BRANCH_SUPPRESSED',`content.branches.${id}`,'The selected branch is missing, inactive, hidden or explicitly suppressed.');continue;
  }
  const cover=typeof profile.cover_asset_id==='string'?profile.cover_asset_id:null;
  const coverOk=cover?await isAssetEligible(website.institute_id,website.id,{id:cover,usage:'branch_cover'}):true;
  if(cover&&!coverOk)addIssue(suppressed,'WEBSITE_ASSET_SUPPRESSED',`content.branches.${id}.cover_asset_id`,'The branch image is unavailable or revoked and was omitted.');
  const projected={description:asText(profile.description),public_phone:profile.public_phone as string|null,public_email:profile.public_email as string|null,whatsapp_number:profile.whatsapp_number as string|null,opening_hours:profile.opening_hours as Record<string,unknown>,maps_url:profile.maps_url as string|null,cover_asset_id:cover&&coverOk?cover:null,is_visible:true,display_order:profile.display_order};
  if(websiteBranchProfileSchema.safeParse(projected).success===false||hasMarkup(projected)||hasMarkup([source.code,source.name,source.address,source.city,source.state,source.postal_code])){addIssue(suppressed,'WEBSITE_BRANCH_SUPPRESSED',`content.branches.${id}`,'The branch profile contains unsupported or unsafe public information and was omitted.');continue;}
  allowedBranches.add(id);
  branches.push({id,code:asText(source.code),name:asText(source.name),address:asText(source.address),city:asText(source.city),state:asText(source.state),postal_code:asText(source.postal_code),description:asText(profile.description),public_phone:typeof profile.public_phone==='string'?profile.public_phone:null,public_email:typeof profile.public_email==='string'?profile.public_email:null,whatsapp_number:typeof profile.whatsapp_number==='string'?profile.whatsapp_number:null,opening_hours:(profile.opening_hours&&typeof profile.opening_hours==='object'?profile.opening_hours:{}) as Record<string,unknown>,maps_url:typeof profile.maps_url==='string'?profile.maps_url:null,cover_asset_id:cover&&coverOk?cover:null,display_order:profile.display_order});
 }

 const courseLinks=selectedCourseIds.length?await db.from('academic_course_branches').select('course_id,branch_id').eq('institute_id',website.institute_id).in('course_id',courseProfiles.map((item)=>String(item.course_id))):{data:[],error:null};
 if(courseLinks.error)throw courseLinks.error;
 const courseBranches=new Map<string,string[]>();for(const link of rows<ProfileRow>(courseLinks.data)){const list=courseBranches.get(String(link.course_id))??[];list.push(String(link.branch_id));courseBranches.set(String(link.course_id),list);}
 const courses:WebsiteSnapshot['content']['courses']=[];
 for(const id of selectedCourseIds){
  const profile=courseById.get(id),source=profile?courseSources.get(String(profile.course_id)):undefined;
  if(!profile||!source||source.status!=='active'||!profile.is_visible||privateSuppressed(website,'course_profile',id)){
   addIssue(suppressed,'WEBSITE_COURSE_SUPPRESSED',`content.courses.${id}`,'The selected course is missing, inactive, hidden or explicitly suppressed.');continue;
  }
  const cover=typeof profile.cover_asset_id==='string'?profile.cover_asset_id:null;
  const coverOk=cover?await isAssetEligible(website.institute_id,website.id,{id:cover,usage:'course_cover'}):true;
  if(cover&&!coverOk)addIssue(suppressed,'WEBSITE_ASSET_SUPPRESSED',`content.courses.${id}.cover_asset_id`,'The course image is unavailable or revoked and was omitted.');
  const liveCourseBranchIds=source.branch_availability_type==='all'?branches.map((branch)=>String(branch.id)):((courseBranches.get(String(source.id))??[]).map((id2)=>branchProfiles.find((branch)=>branch.branch_id===id2)?.id).filter((id2):id2 is string=>typeof id2==='string'&&allowedBranches.has(id2)));
  const projected={slug:asText(profile.slug),short_description:asText(profile.short_description),description:asText(profile.description),eligibility:asText(profile.eligibility),highlights:Array.isArray(profile.highlights)?profile.highlights:[],cover_asset_id:cover&&coverOk?cover:null,price_display_mode:profile.price_display_mode,display_price:profile.display_price,seo:profile.seo,is_visible:true,display_order:profile.display_order};
  if(websiteCourseProfileSchema.safeParse(projected).success===false||hasMarkup(projected)||hasMarkup([source.name,source.duration_unit])){addIssue(suppressed,'WEBSITE_COURSE_SUPPRESSED',`content.courses.${id}`,'The course profile contains unsupported or unsafe public information and was omitted.');continue;}
  courses.push({id,slug:asText(profile.slug),name:asText(source.name),duration_value:asNumberOrNull(source.duration_value),duration_unit:typeof source.duration_unit==='string'?source.duration_unit:null,short_description:asText(profile.short_description),description:asText(profile.description),eligibility:asText(profile.eligibility),highlights:Array.isArray(profile.highlights)?profile.highlights:[],price_display_mode:profile.price_display_mode as 'hidden'|'starting_from'|'fixed',display_price:asNumberOrNull(profile.display_price),seo:(profile.seo&&typeof profile.seo==='object'?profile.seo:{}) as Record<string,unknown>,available_branch_ids:unique(liveCourseBranchIds),cover_asset_id:cover&&coverOk?cover:null,display_order:profile.display_order});
 }

 const faculty:WebsiteSnapshot['content']['faculty']=[];
 for(const id of selectedFacultyIds){
  const profile=facultyById.get(id),source=profile?facultySources.get(String(profile.professor_id)):undefined;
  if(!profile||!source||source.status!=='active'||!profile.is_visible||!profile.consent_confirmed_at||profile.consent_withdrawn_at||profile.removed_at||privateSuppressed(website,'faculty_profile',id)){
   addIssue(suppressed,'WEBSITE_FACULTY_SUPPRESSED',`content.faculty.${id}`,'The selected faculty profile is missing, inactive, unapproved, withdrawn, hidden or explicitly suppressed.');continue;
  }
  const photo=typeof profile.photo_asset_id==='string'?profile.photo_asset_id:null;
  const photoOk=photo?await isAssetEligible(website.institute_id,website.id,{id:photo,usage:'faculty_photo'}):true;
  if(photo&&!photoOk)addIssue(suppressed,'WEBSITE_ASSET_SUPPRESSED',`content.faculty.${id}.photo_asset_id`,'The faculty image is unavailable or revoked and was omitted.');
  const projected={display_name:asText(profile.display_name),designation:asText(profile.designation),qualification:asText(profile.qualification),experience_years:asNumberOrNull(profile.experience_years),specializations:Array.isArray(profile.specializations)?profile.specializations:[],biography:asText(profile.biography),photo_asset_id:photo&&photoOk?photo:null,is_visible:true,display_order:profile.display_order};
  if(websiteFacultyProfileSchema.safeParse(projected).success===false||hasMarkup(projected)){addIssue(suppressed,'WEBSITE_FACULTY_SUPPRESSED',`content.faculty.${id}`,'The faculty profile contains unsupported or unsafe public information and was omitted.');continue;}
  faculty.push({id,display_name:asText(profile.display_name),designation:asText(profile.designation),qualification:asText(profile.qualification),experience_years:asNumberOrNull(profile.experience_years),specializations:Array.isArray(profile.specializations)?profile.specializations.filter((value):value is string=>typeof value==='string'):[],biography:asText(profile.biography),photo_asset_id:photo&&photoOk?photo:null,display_order:profile.display_order});
 }

 const eligibleAchievementMap=new Map<string,ProfileRow>();
 if(selectedAchievementIds.length){
  const {data,error}=await serviceDb.rpc('website_achievement_snapshot' as never,{p_website_id:website.id,p_achievement_ids:selectedAchievementIds} as never);
  if(error)throw error;
  for(const item of rows<ProfileRow>(data))eligibleAchievementMap.set(String(item.id),item);
 }
 const achievements:WebsiteSnapshot['content']['achievements']=[];
 for(const id of selectedAchievementIds){
  const item=eligibleAchievementMap.get(id);
  if(!item||privateSuppressed(website,'achievement',id)){
   addIssue(suppressed,'WEBSITE_ACHIEVEMENT_SUPPRESSED',`content.achievements.${id}`,'The selected achievement is not currently eligible or has been explicitly suppressed.');continue;
  }
  if(hasMarkup(item)){addIssue(suppressed,'WEBSITE_ACHIEVEMENT_SUPPRESSED',`content.achievements.${id}`,'The achievement contains unsupported public markup and was omitted.');continue;}
  achievements.push({id,source_type:item.source_type==='external'?'external':'internal',category:asText(item.category),title:asText(item.title),achievement_source:typeof item.achievement_source==='string'?item.achievement_source:null,description:typeof item.description==='string'?item.description:null,year:asNumberOrNull(item.year),marketing_description:typeof item.marketing_description==='string'?item.marketing_description:null});
 }

 const contentTestimonials=Array.isArray(rawConfig.testimonials)?rawConfig.testimonials.filter((item):item is Record<string,unknown>=>Boolean(item&&typeof item==='object')):[];
 const consentDb=serviceDb;
 const testimonials:WebsiteSnapshot['content']['testimonials']=[];
 for(const item of contentTestimonials){
  const id=String(item.id??'');
  if(item.is_visible!==true||typeof item.id!=='string'||privateSuppressed(website,'testimonial',id))continue;
  const {data,error}=await consentDb.rpc('website_testimonial_draft_eligible' as never,{p_website_id:website.id,p_testimonial_id:id} as never);
  if(error)throw error;
  if(data!==true){addIssue(suppressed,'WEBSITE_TESTIMONIAL_SUPPRESSED',`content.testimonials.${id}`,'The testimonial is not currently covered by matching active consent and was omitted.');continue;}
  if(item.photo_asset_id!==null){addIssue(suppressed,'WEBSITE_TESTIMONIAL_PHOTO_SUPPRESSED',`content.testimonials.${id}.photo_asset_id`,'Testimonial photos are not eligible for public delivery and were omitted.');}
  testimonials.push({id,author_name:asText(item.author_name),author_type:item.author_type==='parent'?'parent':'student',text:asText(item.text),course_or_designation:typeof item.course_or_designation==='string'?item.course_or_designation:null,rating:asNumberOrNull(item.rating),photo_asset_id:null,is_visible:true,display_order:typeof item.display_order==='number'?item.display_order:0});
 }

 const safeCourseIds=new Set(courses.map((item)=>item.id)),safeFacultyIds=new Set(faculty.map((item)=>item.id)),safeBranchIds=new Set(branches.map((item)=>item.id)),safeAchievementIds=new Set(achievements.map((item)=>item.id));
 const safeConfiguration=structuredClone(config) as unknown as Record<string,unknown>;
 const pages=Array.isArray(safeConfiguration.pages)?safeConfiguration.pages:[];
 for(const page of pages){if(!page||typeof page!=='object')continue;const sections=(page as Record<string,unknown>).sections;if(!Array.isArray(sections))continue;for(const section of sections){if(!section||typeof section!=='object')continue;const value=section as Record<string,unknown>;
  if(value.type==='featured_courses'&&Array.isArray(value.course_ids))value.course_ids=value.course_ids.filter((id)=>safeCourseIds.has(String(id)));
  if(value.type==='faculty_showcase'&&Array.isArray(value.faculty_ids))value.faculty_ids=value.faculty_ids.filter((id)=>safeFacultyIds.has(String(id)));
  if(value.type==='branches'&&Array.isArray(value.branch_ids))value.branch_ids=value.branch_ids.filter((id)=>safeBranchIds.has(String(id)));
  if(value.type==='achievements'&&Array.isArray(value.achievement_ids))value.achievement_ids=value.achievement_ids.filter((id)=>safeAchievementIds.has(String(id)));
 }}
 const safeTestimonialIds=new Set(testimonials.map((item)=>item.id));
 safeConfiguration.testimonials=contentTestimonials.filter((item)=>typeof item.id==='string'&&safeTestimonialIds.has(item.id)).map((item)=>({id:item.id,author_name:item.author_name,author_type:item.author_type,text:item.text,course_or_designation:item.course_or_designation,rating:item.rating,photo_asset_id:null,is_visible:true,display_order:item.display_order}));
 const assetUses:AssetUse[]=[];
 const addAsset=(id:unknown,usage:AssetUse['usage'])=>{if(typeof id==='string'&&!assetUses.some((item)=>item.id===id&&item.usage===usage))assetUses.push({id,usage});};
 const branding=safeConfiguration.branding as Record<string,unknown>;
 addAsset(branding.logo_asset_id,'logo');addAsset(branding.favicon_asset_id,'favicon');
 const seo=safeConfiguration.seo as Record<string,unknown>;
 addAsset(seo.social_image_asset_id,'social_share');
 const seoPages=seo.pages&&typeof seo.pages==='object'?seo.pages as Record<string,unknown>:{};
 const enabledPublicPages=new Set(pages.filter((page)=>page&&typeof page==='object'&&(page as Record<string,unknown>).enabled===true).map((page)=>String((page as Record<string,unknown>).type)));
 for(const [pageType,value] of Object.entries(seoPages))if(enabledPublicPages.has(pageType)&&value&&typeof value==='object')addAsset((value as Record<string,unknown>).social_image_asset_id,'social_share');
 for(const item of courses){const itemSeo=item.seo&&typeof item.seo==='object'?item.seo as Record<string,unknown>:{};addAsset(itemSeo.social_image_asset_id,'social_share');}
 for(const page of pages)if(page&&typeof page==='object'&&Array.isArray((page as Record<string,unknown>).sections))for(const section of (page as Record<string,unknown>).sections as unknown[]){if(section&&typeof section==='object'&&(section as Record<string,unknown>).image_asset_id){addAsset((section as Record<string,unknown>).image_asset_id,(section as Record<string,unknown>).type==='hero'?'hero':'section_image');}}
 for(const item of courses)addAsset(item.cover_asset_id,'course_cover');for(const item of faculty)addAsset(item.photo_asset_id,'faculty_photo');for(const item of branches)addAsset(item.cover_asset_id,'branch_cover');
 const safeAssetUses:AssetUse[]=[];
 for(const use of assetUses){if(await isAssetEligible(website.institute_id,website.id,use))safeAssetUses.push(use);else addIssue(suppressed,'WEBSITE_ASSET_SUPPRESSED',`asset_references.${use.id}`,'The asset is unavailable, incompatible or revoked and was omitted from the rendering snapshot.');}
 const safeAssetIds=new Set(safeAssetUses.map((item)=>item.id));
 if(typeof branding.logo_asset_id==='string'&&!safeAssetIds.has(branding.logo_asset_id))branding.logo_asset_id=null;
 if(typeof branding.favicon_asset_id==='string'&&!safeAssetIds.has(branding.favicon_asset_id))branding.favicon_asset_id=null;
 if(typeof seo.social_image_asset_id==='string'&&!safeAssetIds.has(seo.social_image_asset_id))seo.social_image_asset_id=null;
 for(const value of Object.values(seoPages))if(value&&typeof value==='object'){const pageSeo=value as Record<string,unknown>;if(typeof pageSeo.social_image_asset_id==='string'&&!safeAssetIds.has(pageSeo.social_image_asset_id))pageSeo.social_image_asset_id=null;}
 for(const item of courses){const itemSeo=item.seo&&typeof item.seo==='object'?item.seo as Record<string,unknown>:{};if(typeof itemSeo.social_image_asset_id==='string'&&!safeAssetIds.has(itemSeo.social_image_asset_id))itemSeo.social_image_asset_id=null;item.seo=itemSeo;}
 for(const page of pages)if(page&&typeof page==='object'&&Array.isArray((page as Record<string,unknown>).sections))for(const section of (page as Record<string,unknown>).sections as unknown[]){if(section&&typeof section==='object'){const value=section as Record<string,unknown>;if(typeof value.image_asset_id==='string'&&!safeAssetIds.has(value.image_asset_id))value.image_asset_id=null;}}
 for(const item of courses)if(item.cover_asset_id&&!safeAssetIds.has(item.cover_asset_id))item.cover_asset_id=null;
 for(const item of faculty)if(item.photo_asset_id&&!safeAssetIds.has(item.photo_asset_id))item.photo_asset_id=null;
 for(const item of branches)if(item.cover_asset_id&&!safeAssetIds.has(item.cover_asset_id))item.cover_asset_id=null;
 const ids=unique(safeAssetUses.map((item)=>item.id));
 const {data:assets,error:assetError}=ids.length?await db.from('website_assets').select('id,asset_type,alt_text').eq('website_id',website.id).in('id',ids):{data:[],error:null};
 if(assetError)throw assetError;
 const assetById=new Map(rows<ProfileRow>(assets).map((item)=>[String(item.id),item]));
 const asset_references=safeAssetUses.filter((use)=>safeAssetIds.has(use.id)).map((use)=>{const altText=asText(assetById.get(use.id)?.alt_text);if(hasMarkup(altText))addIssue(errors,'UNSAFE_MARKUP',`asset_references.${use.id}.alt_text`,'HTML markup is not supported and was removed from the preview rendering.');return{id:use.id,usage:use.usage,asset_type:asText(assetById.get(use.id)?.asset_type),alt_text:hasMarkup(altText)?'':altText};});
 const effective_navigation=(Array.isArray(safeConfiguration.navigation)?safeConfiguration.navigation:[]).filter((item)=>item.visible&&pages.some((page)=>page&&typeof page==='object'&&(page as Record<string,unknown>).type===item.page&&(page as Record<string,unknown>).enabled===true));
 const cleanConfiguration=sanitizeMarkup(safeConfiguration,'configuration',errors) as Record<string,unknown>;
 const identity={id:website.id,slug:website.slug,display_name:asText((cleanConfiguration.branding as Record<string,unknown>).display_name)};
 const candidate={...cleanConfiguration,snapshot_schema_version:1 as const,draft_revision:website.draft_revision,website_identity:identity,effective_navigation,content:{courses,faculty,branches,achievements,testimonials},asset_references};
 const validated=websiteSnapshotSchema.safeParse(candidate);
 if(!validated.success){addIssue(errors,'WEBSITE_SNAPSHOT_INVALID','snapshot','Composed website content does not match the published snapshot contract.');throw Object.assign(new Error('Website snapshot contract failed'),{issues:validated.error.issues});}
 return{snapshot:validated.data,errors,warnings,suppressed,configuration_valid:parsed.success};
}

function privateSuppressed(website:Website,targetType:string,targetId:string):boolean{
 // Revocation identifiers are copied into the internal snapshot context by the resolver.
 const revocations=(website as Website&{_revocations?:Set<string>})._revocations;
 return revocations?.has(`${targetType}:${targetId}`)??false;
}
