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
 const {data:current,error:readError}=await websiteTable(db).select('id,draft_revision').eq('institute_id',instituteId).maybeSingle();
 if(readError)throw readError;if(!current)throw new AppError(404,'WEBSITE_NOT_CONFIGURED','Initialize the website before editing configuration');
 const {data:updated,error}=await websiteTable(db).update({draft_config:parsed.data.configuration,draft_revision:current.draft_revision+1,updated_by:req.instituteContext!.memberId}).eq('id',current.id).eq('draft_revision',parsed.data.expected_revision).select('id,slug,draft_config,draft_revision').maybeSingle();
 if(error)throw error;
 if(!updated)throw new AppError(409,'WEBSITE_DRAFT_REVISION_CONFLICT','Website draft changed; reload the latest configuration before saving');
 res.json({data:{website:{id:updated.id,slug:updated.slug},revision:updated.draft_revision,schema_version:2,configuration:updated.draft_config}});
});

export const websiteConfigurationRouter=router;
