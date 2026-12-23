import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { adminDb } from '../../config/db.js';
import { AppError } from '../../middleware/error.middleware.js';
import { requireInstituteAuth } from '../../middleware/institute-auth.middleware.js';
import { requireInstituteContext } from '../../middleware/institute-context.middleware.js';
import { requireInstitutePermission } from '../../middleware/institute-rbac.middleware.js';
import { rateLimit } from '../../middleware/rate-limit.middleware.js';
import { subscriptionsService } from '../platform/subscriptions/index.js';
import { defaultWebsiteHostname, HostnameValidationError, normalizeHostname } from './website-domains.service.js';

type Db = SupabaseClient;
const db = () => adminDb() as unknown as Db;
const manageAuth = [requireInstituteAuth, requireInstituteContext, requireInstitutePermission('website.manage')];
const listAuth = [requireInstituteAuth, requireInstituteContext, requireInstitutePermission('website.read')];
const registerSchema = z.object({ hostname: z.string().min(1).max(300) }).strict();
const primarySchema = z.object({ domain_id: z.uuid().nullable() }).strict();
type DomainRow = { id:string; website_id:string; hostname:string; registrable_domain:string; status:string; is_primary:boolean; verification_token:string|null; ownership_verified_at:string|null; routing_verified_at:string|null; ssl_ready_at:string|null; provider_domain_id:string|null; last_checked_at:string|null; error_code:string|null; created_at:string; updated_at:string };

const website = async (instituteId: string) => {
  const { data, error } = await db().from('institute_websites').select('id,slug,status').eq('institute_id', instituteId).maybeSingle();
  if (error) throw error;
  if (!data) throw new AppError(404, 'WEBSITE_NOT_CONFIGURED', 'Initialize the website first');
  return data as { id:string; slug:string; status:string };
};
const customEntitled = async (instituteId:string) => {
  const snapshot = await subscriptionsService.resolveEffectiveForInstitute(instituteId);
  return Boolean(snapshot?.business_operations_enabled && snapshot.entitlements.some((e)=>e.feature_key==='website.enabled'&&e.is_enabled) && snapshot.entitlements.some((e)=>e.feature_key==='website.custom_domain'&&e.is_enabled));
};
const effectivePrimary = (w:{slug:string}, domains:DomainRow[], entitled:boolean) => {
  const selected = domains.find((d)=>d.is_primary);
  return entitled && selected?.status==='active' && selected.ownership_verified_at && selected.routing_verified_at && selected.ssl_ready_at ? selected.hostname : defaultWebsiteHostname(w.slug);
};
const mapRpc = (error:{code?:string;message?:string}):never => {
  if (error.code==='P0002') throw new AppError(404,'WEBSITE_DOMAIN_NOT_FOUND','Website domain was not found');
  if (error.code==='23505'||error.message?.includes('WEBSITE_DOMAIN_UNAVAILABLE')) throw new AppError(409,'WEBSITE_DOMAIN_UNAVAILABLE','This hostname cannot be connected');
  if (error.message?.includes('WEBSITE_DOMAIN_LIMIT_REACHED')||error.message?.includes('WEBSITE_DOMAIN_PAIR_INVALID')) throw new AppError(409,'WEBSITE_DOMAIN_LIMIT_REACHED','Only one custom hostname or a matching root and www pair can be connected');
  if (error.message?.includes('WEBSITE_DOMAIN_NOT_ELIGIBLE')) throw new AppError(409,'WEBSITE_DOMAIN_NOT_ELIGIBLE','Only an active verified domain with routing and HTTPS readiness can be primary');
  if (error.code==='42501') throw new AppError(403,'PERMISSION_DENIED','An active institute member is required');
  throw error;
};
const sanitizedErrorCode=(value:string|null)=>value&&/^[A-Z0-9_]{1,64}$/.test(value)?value:value?'DOMAIN_PROVIDER_ERROR':null;

export const websiteDomainsRouter = Router({ mergeParams:true });
websiteDomainsRouter.get('/domains', ...listAuth, async(req,res)=>{
  const w=await website(req.instituteContext!.instituteId);
  const {data:rows,error}=await db().from('website_domains').select('*').eq('website_id',w.id).order('created_at',{ascending:true}); if(error)throw error;
  const domains=(rows??[]) as DomainRow[];const entitled=await customEntitled(req.instituteContext!.instituteId);
  const availability=await db().rpc('website_public_availability',{p_website_id:w.id});if(availability.error)throw availability.error;
  res.json({data:{default_hostname:defaultWebsiteHostname(w.slug),configured_primary_hostname:domains.find((d)=>d.is_primary)?.hostname??null,effective_primary_hostname:effectivePrimary(w,domains,entitled),domains:domains.map((d)=>({...d,error_code:sanitizedErrorCode(d.error_code),verified:Boolean(d.ownership_verified_at),active:d.status==='active'&&Boolean(d.ownership_verified_at&&d.routing_verified_at&&d.ssl_ready_at),provider_domain_id:undefined,permitted_actions:{disconnect:d.status!=='disconnected'&&req.instituteContext!.instituteStatus==='active'}})),entitlement:{custom_domain_enabled:entitled},website_available:Boolean((availability.data as {available?:boolean})?.available)}});
});
websiteDomainsRouter.post('/domains', ...manageAuth, async(req,res)=>{
  const parsed=registerSchema.safeParse(req.body);if(!parsed.success)throw new AppError(400,'WEBSITE_DOMAIN_INVALID','Provide a valid hostname');
  if(req.instituteContext!.instituteStatus!=='active')throw new AppError(403,'INSTITUTE_UNAVAILABLE','Only active institutes can manage a website');
  if(!await customEntitled(req.instituteContext!.instituteId))throw new AppError(403,'WEBSITE_CUSTOM_DOMAIN_UNAVAILABLE','An active subscription with the custom domain entitlement is required');
  let normalized;try{normalized=normalizeHostname(parsed.data.hostname);}catch(error){throw new AppError(400,'WEBSITE_DOMAIN_INVALID',error instanceof HostnameValidationError?error.message:'Invalid hostname');}
  const w=await website(req.instituteContext!.instituteId);const token=randomBytes(32).toString('base64url');
  const result=await db().rpc('register_website_domain',{p_website_id:w.id,p_actor_member_id:req.instituteContext!.memberId,p_hostname:normalized.hostname,p_registrable_domain:normalized.registrableDomain,p_token:token});
  if(result.error)mapRpc(result.error);
  const row=result.data as DomainRow;res.status(201).json({data:{domain:row}});
});
websiteDomainsRouter.get('/domains/:domainId', ...listAuth, async(req,res)=>{
  const w=await website(req.instituteContext!.instituteId);const {data,error}=await db().from('website_domains').select('*').eq('website_id',w.id).eq('id',req.params.domainId).maybeSingle();if(error)throw error;if(!data)throw new AppError(404,'WEBSITE_DOMAIN_NOT_FOUND','Website domain was not found');
  const row=data as DomainRow;res.json({data:{domain:{...row,error_code:sanitizedErrorCode(row.error_code),provider_domain_id:undefined}}});
});
websiteDomainsRouter.put('/domains/primary', ...manageAuth, async(req,res)=>{
  const parsed=primarySchema.safeParse(req.body);if(!parsed.success)throw new AppError(400,'VALIDATION_ERROR','domain_id must be a domain UUID or null');
  const instituteId=req.instituteContext!.instituteId;const w=await website(instituteId);
  if(parsed.data.domain_id!==null&&!await customEntitled(instituteId))throw new AppError(403,'WEBSITE_CUSTOM_DOMAIN_UNAVAILABLE','An active subscription with the custom domain entitlement is required');
  const result=await db().rpc('select_website_primary_domain',{p_website_id:w.id,p_actor_member_id:req.instituteContext!.memberId,p_domain_id:parsed.data.domain_id});if(result.error)mapRpc(result.error);
  res.json({data:{configured_primary_hostname:(result.data as DomainRow|null)?.hostname??null,effective_primary_hostname:parsed.data.domain_id?(result.data as DomainRow).hostname:defaultWebsiteHostname(w.slug)}});
});
websiteDomainsRouter.delete('/domains/:domainId', ...manageAuth, async(req,res)=>{
  const w=await website(req.instituteContext!.instituteId);const result=await db().rpc('disconnect_website_domain',{p_website_id:w.id,p_actor_member_id:req.instituteContext!.memberId,p_domain_id:req.params.domainId});if(result.error)mapRpc(result.error);res.json({data:{domain:result.data}});
});

export const publicWebsiteResolutionRouter = Router();
const resolverLimit=rateLimit({windowMs:60_000,max:120,getKey:(req)=>`website-resolve:${req.ip??'unknown'}`});
publicWebsiteResolutionRouter.get('/resolve',resolverLimit,async(req,res)=>{
  let requested;try{requested=normalizeHostname(req.query.hostname,{allowReserved:true}).hostname;}catch{throw new AppError(404,'WEBSITE_NOT_FOUND','Website not found');}
  const base=defaultWebsiteHostname('site').slice('site.'.length);
  type ResolvedWebsite = {id:string;slug:string;institute_id:string};
  let found: ResolvedWebsite|null=null;let isCustom=false;
  if(requested.endsWith(`.${base}`)){
    const slug=requested.slice(0,-(`.${base}`).length);if(!slug||slug.includes('.')||! /^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$/.test(slug))throw new AppError(404,'WEBSITE_NOT_FOUND','Website not found');
    const {data,error}=await db().from('institute_websites').select('id,slug,institute_id').eq('slug',slug).maybeSingle();if(error)throw error;found=data as ResolvedWebsite|null;
  }else{
    const {data,error}=await db().from('website_domains').select('website_id,hostname,status,ownership_verified_at,routing_verified_at,ssl_ready_at,is_primary').eq('hostname',requested).eq('status','active').not('ownership_verified_at','is',null).not('routing_verified_at','is',null).not('ssl_ready_at','is',null).maybeSingle();if(error)throw error;
    if(data){const {data:w,error:websiteError}=await db().from('institute_websites').select('id,slug,institute_id').eq('id',data.website_id).maybeSingle();if(websiteError)throw websiteError;if(w){found=w as ResolvedWebsite;isCustom=true;}}
  }
  if(!found)throw new AppError(404,'WEBSITE_NOT_FOUND','Website not found');
  const availability=await db().rpc('website_public_availability',{p_website_id:found.id});if(availability.error)throw availability.error;if(!(availability.data as {available?:boolean})?.available)throw new AppError(404,'WEBSITE_NOT_FOUND','Website not found');
  const snapshot=await subscriptionsService.resolveEffectiveForInstitute(found.institute_id);const customEntitled=Boolean(snapshot?.entitlements.some((e)=>e.feature_key==='website.custom_domain'&&e.is_enabled));
  const {data:domainRows,error}=await db().from('website_domains').select('hostname,status,is_primary,ownership_verified_at,routing_verified_at,ssl_ready_at').eq('website_id',found.id).eq('status','active').not('ownership_verified_at','is',null).not('routing_verified_at','is',null).not('ssl_ready_at','is',null);if(error)throw error;
  const primary=(customEntitled?(domainRows??[]).find((d)=>d.is_primary)?.hostname:null)??defaultWebsiteHostname(found.slug);
  if(isCustom&&!customEntitled)throw new AppError(404,'WEBSITE_NOT_FOUND','Website not found');
  res.json({data:{slug:found.slug,requested_hostname:requested,primary_hostname:primary,redirect_required:requested!==primary}});
});
