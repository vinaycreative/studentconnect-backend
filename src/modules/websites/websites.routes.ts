import { Router } from 'express';
import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import { userDb } from '../../config/db.js';
import { AppError } from '../../middleware/error.middleware.js';
import { requireInstituteAuth } from '../../middleware/institute-auth.middleware.js';
import { requireInstituteContext } from '../../middleware/institute-context.middleware.js';
import { requireInstitutePermission } from '../../middleware/institute-rbac.middleware.js';
import { requireActiveSubscription, requireFeatureEntitlement } from '../../middleware/subscription.middleware.js';
import { subscriptionsService } from '../platform/subscriptions/index.js';
import { buildDefaultWebsiteConfiguration } from './website-configuration.schema.js';
import { websiteConfigurationRouter } from './website-configuration.routes.js';
import { websiteProfilesRouter } from './website-profiles.routes.js';
import { websiteAssetsRouter } from './website-assets.routes.js';
import { websiteAchievementsRouter } from './website-achievements.routes.js';
import { websiteTestimonialsRouter } from './website-testimonials.routes.js';
import { websitePublicationRouter } from './website-publication.routes.js';
import { websiteDomainsRouter } from './website-domains.routes.js';
import { websitePreviewManagementRouter } from './website-preview-sessions.routes.js';
import { defaultWebsiteDomainSuffix, defaultWebsiteHostname, defaultWebsiteUrl, reservedWebsiteSlugs, websiteSlugSchema } from './website-domains.service.js';
export { websiteSlugSchema };

const slugInput = websiteSlugSchema;
const bodySchema = z.object({ slug: slugInput.optional() }).strict();
type WebsiteRow = { id:string; institute_id:string; slug:string; status:string; draft_revision:number; published_revision:number|null; first_published_at:string|null; published_at:string|null; unpublished_at:string|null; };
type WebsiteDb = SupabaseClient;
const dbFor = (token:string): WebsiteDb => userDb(token) as unknown as WebsiteDb;
const table = (db:WebsiteDb) => db.from('institute_websites');
const host = (slug:string) => defaultWebsiteHostname(slug);
const overview = (row:WebsiteRow) => ({ id:row.id, slug:row.slug, status:row.status, default_hostname:host(row.slug), default_website_url:defaultWebsiteUrl(host(row.slug)), draft_revision:row.draft_revision, published_revision:row.published_revision, first_published_at:row.first_published_at, published_at:row.published_at, unpublished_at:row.unpublished_at, has_unpublished_changes:row.published_revision!==null&&row.draft_revision>row.published_revision });

export const websitesRouter = Router({ mergeParams:true });
websitesRouter.use(websiteConfigurationRouter);
websitesRouter.use(websiteProfilesRouter);
websitesRouter.use(websiteAssetsRouter);
websitesRouter.use(websiteAchievementsRouter);
websitesRouter.use(websiteTestimonialsRouter);
websitesRouter.use(websitePublicationRouter);
websitesRouter.use(websiteDomainsRouter);
websitesRouter.use(websitePreviewManagementRouter);
const auth = [requireInstituteAuth, requireInstituteContext];
websitesRouter.get('/', ...auth, requireInstitutePermission('website.read'), async (req,res) => {
  const token=req.instituteAuth!.accessToken; const instituteId=req.instituteContext!.instituteId;
  const [{data,error},snapshot]=await Promise.all([
    table(dbFor(token)).select('id,institute_id,slug,status,draft_revision,published_revision,first_published_at,published_at,unpublished_at,published_config').eq('institute_id',instituteId).maybeSingle(),
    subscriptionsService.resolveEffectiveForInstitute(instituteId),
  ]);
  if(error) throw error;
  const entitlementEnabled=Boolean(snapshot?.entitlements.some((item)=>item.feature_key==='website.enabled' && item.is_enabled));
  const managementAvailable=req.instituteContext!.instituteStatus==='active' && Boolean(snapshot?.business_operations_enabled) && entitlementEnabled;
  let availabilityReason:string|null=null;
  if(data?.status!=='published')availabilityReason=data?.status==='unpublished'?'manually_unpublished':'not_published';
  else if(req.instituteContext!.instituteStatus!=='active')availabilityReason='institute_unavailable';
  else if(!snapshot?.business_operations_enabled)availabilityReason='subscription_unavailable';
  else if(!entitlementEnabled)availabilityReason='website_entitlement_disabled';
  else if(!data.published_config||typeof data.published_config!=='object'||(data.published_config as {snapshot_schema_version?:unknown}).snapshot_schema_version!==1)availabilityReason='published_snapshot_invalid';
  const hasPermission=(permission:string)=>req.instituteRbac?.isOwner===true||Boolean(req.instituteRbac?.permissions.includes(permission));
  res.json({data:{configured:Boolean(data),default_domain_suffix:defaultWebsiteDomainSuffix(),website:data ? overview(data as WebsiteRow) : null,entitlement:{enabled:entitlementEnabled,subscription_status:snapshot?.subscription_status ?? 'unsubscribed'},effective_availability:{available:availabilityReason===null,reason:availabilityReason},permitted_actions:{initialize:!data&&managementAvailable&&hasPermission('website.manage'),manage_identity:Boolean(data)&&managementAvailable&&hasPermission('website.manage'),preview:Boolean(data)&&managementAvailable&&hasPermission('website.preview')&&hasPermission('website.content.read'),publish:Boolean(data)&&managementAvailable&&hasPermission('website.publish')&&hasPermission('website.content.read'),unpublish:Boolean(data)&&data?.status==='published'&&hasPermission('website.unpublish'),revoke_content:Boolean(data)&&hasPermission('website.content.revoke')}}});
});
websitesRouter.post('/initialize', ...auth, requireActiveSubscription, requireFeatureEntitlement('website.enabled'), requireInstitutePermission('website.manage'), async (req,res) => {
  const parsed=bodySchema.safeParse(req.body); if(!parsed.success) throw new AppError(400,'VALIDATION_ERROR','Invalid website slug');
  const token=req.instituteAuth!.accessToken; const instituteId=req.instituteContext!.instituteId; const db=dbFor(token);
  const {data:existing,error:readError}=await table(db).select('*').eq('institute_id',instituteId).maybeSingle();
  if(readError) throw readError;
  if(existing) { res.json({data:{configured:true,website:overview(existing as WebsiteRow)}}); return; }
  const {data:institute,error:instituteError}=await db.from('institutes').select('name,description,branding,email,phone,address,city,state,postal_code,country_code,status').eq('id',instituteId).single();
  if(instituteError) throw instituteError;
  if(institute.status !== 'active') throw new AppError(403,'INSTITUTE_UNAVAILABLE','Only active institutes can manage a website');
  let slug=parsed.data.slug ?? String(institute.name).toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').replace(/-+$/g,'').slice(0,63);
  if(!slug) slug='institute';
  if(!parsed.data.slug) { const base=slug.slice(0,55); let n=1; while(reservedWebsiteSlugs.has(slug) || (await table(db).select('id').eq('slug',slug).maybeSingle()).data) { slug=`${base}-${n++}`; } }
  const draft_config=buildDefaultWebsiteConfiguration(institute);
  const {data,error}=await table(db).insert({institute_id:instituteId,slug,status:'draft',draft_config,draft_revision:1,created_by:req.instituteContext!.memberId,updated_by:req.instituteContext!.memberId}).select('*').single();
  if(error && error.code==='23505') { const {data:prior}=await table(db).select('*').eq('institute_id',instituteId).maybeSingle(); if(prior){res.json({data:{configured:true,website:overview(prior as WebsiteRow)}});return;} throw new AppError(409,'WEBSITE_SLUG_TAKEN','Website slug is unavailable'); }
  if(error) throw error; res.status(201).json({data:{configured:true,website:overview(data as WebsiteRow)}});
});
websitesRouter.get('/slug-availability', ...auth, requireInstitutePermission('website.read'), async (req,res) => {
  const parsed=slugInput.safeParse(req.query.slug); if(!parsed.success){res.json({data:{valid:false,available:false}});return;}
  const db=dbFor(req.instituteAuth!.accessToken); const instituteId=req.instituteContext!.instituteId;
  const {data:institute,error:instituteError}=await db.from('institutes').select('status').eq('id',instituteId).single();
  if(instituteError) throw instituteError;
  if(institute.status !== 'active') throw new AppError(403,'INSTITUTE_UNAVAILABLE','Only active institutes can manage a website');
  const {data:own}=await table(db).select('slug').eq('institute_id',instituteId).maybeSingle();
  const {data:match,error}=await table(db).select('id').eq('slug',parsed.data).maybeSingle(); if(error) throw error;
  res.json({data:{valid:true,available:!match || own?.slug===parsed.data}});
});
websitesRouter.patch('/slug', ...auth, requireActiveSubscription, requireFeatureEntitlement('website.enabled'), requireInstitutePermission('website.manage'), async (req,res) => {
  const parsed=bodySchema.safeParse(req.body); if(!parsed.success || !parsed.data.slug) throw new AppError(400,'VALIDATION_ERROR','A valid slug is required');
  const db=dbFor(req.instituteAuth!.accessToken); const instituteId=req.instituteContext!.instituteId;
  const {data:institute,error:instituteError}=await db.from('institutes').select('status').eq('id',instituteId).single();
  if(instituteError) throw instituteError;
  if(institute.status !== 'active') throw new AppError(403,'INSTITUTE_UNAVAILABLE','Only active institutes can manage a website');
  const {data:website,error}=await table(db).select('*').eq('institute_id',instituteId).single(); if(error || !website) throw new AppError(404,'WEBSITE_NOT_CONFIGURED','Initialize the website first');
  if(website.first_published_at) throw new AppError(409,'WEBSITE_SLUG_LOCKED','Website slug is locked after first publication');
  const {data,error:updateError}=await table(db).update({slug:parsed.data.slug,updated_by:req.instituteContext!.memberId}).eq('id',website.id).is('first_published_at',null).select('*').single();
  if(updateError?.code==='23505') throw new AppError(409,'WEBSITE_SLUG_TAKEN','Website slug is unavailable');
  if(updateError) throw updateError; res.json({data:{configured:true,website:overview(data as WebsiteRow)}});
});
