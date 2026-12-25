import { Router } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { userDb } from '../../config/db.js';
import { AppError } from '../../middleware/error.middleware.js';
import { requireInstituteAuth } from '../../middleware/institute-auth.middleware.js';
import { requireInstituteContext } from '../../middleware/institute-context.middleware.js';
import { requireInstitutePermission } from '../../middleware/institute-rbac.middleware.js';
import { requireActiveSubscription, requireFeatureEntitlement } from '../../middleware/subscription.middleware.js';
import { modernTemplate, normalizeWebsiteConfiguration, websiteConfigurationSchema } from './website-configuration.schema.js';
import { assertWebsiteAssetsEligible, type WebsiteAssetReference } from './website-assets.service.js';

type Db=SupabaseClient;
const dbFor=(token:string):Db=>userDb(token) as unknown as Db;
const websiteTable=(db:Db)=>db.from('institute_websites');
const updateSchema=z.object({expected_revision:z.number().int().positive(),configuration:websiteConfigurationSchema}).strict();
const router=Router({mergeParams:true});
const auth=[requireInstituteAuth,requireInstituteContext];

router.get('/templates',...auth,requireInstitutePermission('website.read'),(_req,res)=>{
 res.json({data:{templates:[modernTemplate]}});
});

router.get('/configuration',...auth,requireInstitutePermission('website.read'),async(req,res)=>{
 const db=dbFor(req.instituteAuth!.accessToken),instituteId=req.instituteContext!.instituteId;
 const [{data:website,error},{data:institute,instituteError}]=await Promise.all([
  websiteTable(db).select('id,slug,draft_config,draft_revision').eq('institute_id',instituteId).maybeSingle(),
  db.from('institutes').select('name,description,branding,email,phone,address,city,state,postal_code,country_code').eq('id',instituteId).single().then((result)=>({data:result.data,instituteError:result.error})),
 ]);
 if(error)throw error;if(instituteError)throw instituteError;if(!institute)throw new AppError(404,'INSTITUTE_NOT_FOUND','Institute not found');
 if(!website)throw new AppError(404,'WEBSITE_NOT_CONFIGURED','Initialize the website before retrieving its configuration');
 const configuration=normalizeWebsiteConfiguration(website.draft_config,institute);
 const currentValid=websiteConfigurationSchema.safeParse(website.draft_config).success;
 const enabledPages=new Set(configuration.pages.filter((page)=>page.enabled).map((page)=>page.type));
 const effectiveNavigation=configuration.navigation.filter((item)=>item.visible&&enabledPages.has(item.page));
 res.json({data:{website:{id:website.id,slug:website.slug},revision:website.draft_revision,schema_version:configuration.schema_version,configuration,effective_navigation:effectiveNavigation,upgrade_available:!currentValid}});
});

router.put('/configuration',...auth,requireActiveSubscription,requireFeatureEntitlement('website.enabled'),requireInstitutePermission('website.manage'),async(req,res)=>{
 if(req.instituteContext!.instituteStatus!=='active')throw new AppError(403,'INSTITUTE_UNAVAILABLE','Only active institutes can edit website configuration');
 if(Buffer.byteLength(JSON.stringify(req.body??{}),'utf8')>64*1024)throw new AppError(413,'PAYLOAD_TOO_LARGE','Website configuration exceeds 64 KB');
 const parsed=updateSchema.safeParse(req.body);
 if(!parsed.success)throw new AppError(400,'WEBSITE_CONFIGURATION_INVALID','Website configuration is invalid');
 const db=dbFor(req.instituteAuth!.accessToken),instituteId=req.instituteContext!.instituteId;
 const {data:current,error:readError}=await websiteTable(db).select('id,slug,draft_revision').eq('institute_id',instituteId).maybeSingle();
 if(readError)throw readError;if(!current)throw new AppError(404,'WEBSITE_NOT_CONFIGURED','Initialize the website before editing configuration');
 const refs={course:[] as string[],faculty:[] as string[],branch:[] as string[]};
 for(const page of parsed.data.configuration.pages)for(const section of page.sections){
  if(section.type==='featured_courses')refs.course.push(...section.course_ids);
  if(section.type==='faculty_showcase')refs.faculty.push(...section.faculty_ids);
  if(section.type==='branches')refs.branch.push(...section.branch_ids);
 }
 const checks=await Promise.all(([['website_courses',refs.course],['website_faculty',refs.faculty],['website_branches',refs.branch]] as const).map(async([tableName,ids])=>{
  if(!ids.length)return true;
  let query=db.from(tableName).select('id').eq('website_id',current.id).eq('is_visible',true).in('id',ids);
  if(tableName==='website_faculty')query=query.not('consent_confirmed_at','is',null).is('consent_withdrawn_at',null).is('removed_at',null);
  const {data,error}=await query;
  if(error)throw error;return (data?.length??0)===new Set(ids).size;
 }));
 if(checks.some((valid)=>!valid))throw new AppError(400,'INVALID_WEBSITE_PROFILE_REFERENCE','Configuration references an unavailable or ineligible website profile');
 const assetReferences:WebsiteAssetReference[]=[];
 if(parsed.data.configuration.branding.logo_asset_id)assetReferences.push({id:parsed.data.configuration.branding.logo_asset_id,usage:'logo'});
 if(parsed.data.configuration.branding.favicon_asset_id)assetReferences.push({id:parsed.data.configuration.branding.favicon_asset_id,usage:'favicon'});
 for(const page of parsed.data.configuration.pages)for(const section of page.sections){if(section.type==='hero'&&section.image_asset_id)assetReferences.push({id:section.image_asset_id,usage:'hero'});if(section.type==='about'&&section.image_asset_id)assetReferences.push({id:section.image_asset_id,usage:'section_image'});}
 if(parsed.data.configuration.seo.social_image_asset_id)assetReferences.push({id:parsed.data.configuration.seo.social_image_asset_id,usage:'social_share'});
 for(const pageSeo of Object.values(parsed.data.configuration.seo.pages))if(pageSeo?.social_image_asset_id)assetReferences.push({id:pageSeo.social_image_asset_id,usage:'social_share'});
 for(const testimonial of parsed.data.configuration.testimonials)if(testimonial.photo_asset_id)assetReferences.push({id:testimonial.photo_asset_id,usage:'marketing'});
 await assertWebsiteAssetsEligible({instituteId,websiteId:current.id,references:assetReferences});
 const {data:saved,error}=await db.rpc('save_website_draft_configuration',{p_website_id:current.id,p_expected_revision:parsed.data.expected_revision,p_configuration:parsed.data.configuration});
 if(error){if(error.code==='40001')throw new AppError(409,'WEBSITE_DRAFT_REVISION_CONFLICT','Website draft changed; reload the latest configuration before saving');if(error.code==='23503')throw new AppError(400,error.message.includes('ACHIEVEMENT')?'INVALID_WEBSITE_ACHIEVEMENT_REFERENCE':'INVALID_WEBSITE_TESTIMONIAL_REFERENCE','A referenced website item is unavailable or ineligible');if(error.code==='42501')throw new AppError(409,'WEBSITE_TESTIMONIAL_CONSENT_REQUIRED','Visible testimonials require current explicit consent');if(error.code==='22023')throw new AppError(400,'WEBSITE_CONFIGURATION_INVALID','Website configuration or testimonial content is invalid');throw error;}
 const result=saved as {draft_revision:number;configuration:unknown};
 res.json({data:{website:{id:current.id,slug:current.slug},revision:result.draft_revision,schema_version:2,configuration:result.configuration}});
});

export const websiteConfigurationRouter=router;
