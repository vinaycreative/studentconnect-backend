import { randomBytes, randomUUID } from 'node:crypto';
import { Router } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { adminDb } from '../../config/db.js';
import { env } from '../../config/env.js';
import { AppError } from '../../middleware/error.middleware.js';
import { requireInstituteAuth } from '../../middleware/institute-auth.middleware.js';
import { requireInstituteContext } from '../../middleware/institute-context.middleware.js';
import { requireInstitutePermission } from '../../middleware/institute-rbac.middleware.js';
import { rateLimit } from '../../middleware/rate-limit.middleware.js';
import { requireActiveSubscription } from '../../middleware/subscription.middleware.js';
import { subscriptionsService } from '../platform/subscriptions/index.js';
import { websiteTemporarilyUnavailable } from './public-website.service.js';
import { defaultWebsiteDomainSuffix, defaultWebsiteHostname, defaultWebsiteUrl, HostnameValidationError, normalizeHostname, reservedWebsiteSlugs, resolveEffectivePrimaryHostname } from './website-domains.service.js';
import { hasOwnershipTxtRecord, hasTxtRecordAt, httpsReady, ownershipRecordName } from './domain-verification.service.js';
import { VercelProviderError, vercelClient, type VercelClient } from './vercel-client.js';

type Db = SupabaseClient;
const db = () => adminDb() as unknown as Db;
const manageAuth = [requireInstituteAuth, requireInstituteContext, requireActiveSubscription, requireInstitutePermission('website.manage')];
const listAuth = [requireInstituteAuth, requireInstituteContext, requireInstitutePermission('website.read')];
const registerSchema = z.object({ hostname: z.string().min(1).max(300) }).strict();
const primarySchema = z.object({ domain_id: z.uuid().nullable() }).strict();
type DomainRow = { id:string; website_id:string; hostname:string; registrable_domain:string; status:string; is_primary:boolean; verification_token:string|null; ownership_verified_at:string|null; routing_verified_at:string|null; ssl_ready_at:string|null; provider_domain_id:string|null; provider_verification:unknown; provider_dns_instructions:unknown; provider_verified_at:string|null; provider_operation_id:string; provider_operation_pending:boolean; provider_cleanup_pending:boolean; last_checked_at:string|null; error_code:string|null; created_at:string; updated_at:string };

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
  if (error.message?.includes('WEBSITE_DOMAIN_CLEANUP_PENDING')) throw new AppError(409,'WEBSITE_DOMAIN_CLEANUP_PENDING','Provider cleanup must finish before this hostname can be reconnected');
  if (error.message?.includes('WEBSITE_DOMAIN_LIMIT_REACHED')||error.message?.includes('WEBSITE_DOMAIN_PAIR_INVALID')) throw new AppError(409,'WEBSITE_DOMAIN_LIMIT_REACHED','Only one custom hostname or a matching root and www pair can be connected');
  if (error.message?.includes('WEBSITE_DOMAIN_NOT_ELIGIBLE')) throw new AppError(409,'WEBSITE_DOMAIN_NOT_ELIGIBLE','Only an active verified domain with routing and HTTPS readiness can be primary');
  if (error.code==='42501') throw new AppError(403,'PERMISSION_DENIED','An active institute member is required');
  throw error;
};
const sanitizedErrorCode=(value:string|null)=>value&&/^[A-Z0-9_]{1,64}$/.test(value)?value:value?'DOMAIN_PROVIDER_ERROR':null;
const providerErrorResponse=(error:unknown,response?:{setHeader(name:string,value:string):void}):never=>{
  if(error instanceof VercelProviderError){
    if(error.code==='VERCEL_INTEGRATION_UNAVAILABLE')throw new AppError(503,'WEBSITE_DOMAIN_INTEGRATION_UNAVAILABLE','Custom domain provider integration is not configured');
    if(error.code==='VERCEL_RATE_LIMITED'){if(error.retryAfterSeconds&&response)response.setHeader('Retry-After',String(error.retryAfterSeconds));throw new AppError(429,'WEBSITE_DOMAIN_PROVIDER_RATE_LIMITED','The domain provider is rate limited; retry after the indicated delay');}
    if(error.code==='VERCEL_DOMAIN_CONFLICT')throw new AppError(409,'WEBSITE_DOMAIN_PROVIDER_CONFLICT','The hostname is already assigned to a different provider project');
    if(error.code==='VERCEL_CONFIGURATION_ERROR')throw new AppError(503,'WEBSITE_DOMAIN_PROVIDER_CONFIGURATION_ERROR','The domain provider credentials or project scope are invalid');
    throw new AppError(503,error.code,'The domain provider could not complete this operation');
  }
  throw error;
};
const ownerInstruction=(row:DomainRow)=>({type:'TXT',name:ownershipRecordName(row.hostname),value:row.verification_token,purpose:'studentconnect_ownership',verified:Boolean(row.ownership_verified_at),name_format:'absolute'});
const safeProviderDetails=(row:DomainRow)=>({
  status:row.status,
  ownership_verified:Boolean(row.ownership_verified_at),
  provider_verified:Boolean(row.provider_verified_at),
  dns_routing_verified:Boolean(row.routing_verified_at),
  https_ready:Boolean(row.ssl_ready_at),
  dns_instructions:[ownerInstruction(row),...(Array.isArray(row.provider_dns_instructions)?row.provider_dns_instructions:[])],
  provider_verification:Array.isArray(row.provider_verification)?row.provider_verification:[],
  last_checked_at:row.last_checked_at,
  status_is_last_known:true,
  error_code:sanitizedErrorCode(row.error_code),
  cleanup_pending:row.provider_cleanup_pending,
});
const projectAssociationIsValid=(projectId:string)=>projectId===env.VERCEL_WEBSITE_PROJECT_ID;
const providerInstructions=(row:DomainRow,config:{configuredBy:string|null;misconfigured:boolean;recommendedIPv4:{rank?:number;value:string|string[]}[];recommendedCNAME:{rank?:number;value:string|string[]}[]},challenges:{type:string;domain:string;value:string;reason?:string}[])=>{
  const instructions:Record<string,unknown>[]=[];
  const relativeName=row.hostname===row.registrable_domain?'@':row.hostname.slice(0,-row.registrable_domain.length).replace(/\.$/,'');
  if(config.recommendedIPv4.length){const best=config.recommendedIPv4.filter((item)=>item.rank===undefined||item.rank===1);for(const item of best)for(const value of Array.isArray(item.value)?item.value:[item.value])instructions.push({type:'A',name:relativeName,value,purpose:'vercel_routing',name_format:'relative_to_dns_zone'});}
  if(config.recommendedCNAME.length){const best=config.recommendedCNAME.filter((item)=>item.rank===undefined||item.rank===1);for(const item of best)for(const value of Array.isArray(item.value)?item.value:[item.value])instructions.push({type:'CNAME',name:relativeName,value,purpose:'vercel_routing',name_format:'relative_to_dns_zone'});}
  for(const challenge of challenges)if(challenge.type.toUpperCase()==='TXT')instructions.push({type:'TXT',name:challenge.domain,value:challenge.value,purpose:'vercel_verification',verified:false,name_format:'absolute'});
  return instructions;
};
const verificationLimit=rateLimit({windowMs:60*60_000,max:8,getKey:(req)=>`website-domain-verify:${req.instituteContext?.instituteId??req.ip??'unknown'}`});
const providerTeamVerificationLimit=rateLimit({windowMs:60*60_000,max:40,getKey:()=>`website-domain-provider-verification:${env.VERCEL_TEAM_ID??'unconfigured'}`});
const registrationLimit=rateLimit({windowMs:60*60_000,max:5,getKey:(req)=>`website-domain-register:${req.instituteContext?.instituteId??req.ip??'unknown'}`});

type DomainProvider = Pick<VercelClient,'isConfigured'|'getProjectDomain'|'addProjectDomain'|'verifyProjectDomain'|'getDomainConfig'|'removeProjectDomain'>;
type DomainRouteDependencies = { provider?:DomainProvider; ownershipTxtCheck?:typeof hasOwnershipTxtRecord; providerTxtCheck?:typeof hasTxtRecordAt; httpsCheck?:typeof httpsReady };
export const createWebsiteDomainsRouter = (dependencies:DomainRouteDependencies = {}) => {
const provider=dependencies.provider??vercelClient;
const ownershipTxtCheck=dependencies.ownershipTxtCheck??hasOwnershipTxtRecord;
const providerTxtCheck=dependencies.providerTxtCheck??hasTxtRecordAt;
const httpsCheck=dependencies.httpsCheck??httpsReady;
const websiteDomainsRouter = Router({ mergeParams:true });
websiteDomainsRouter.get('/domains', ...listAuth, async(req,res)=>{
  const w=await website(req.instituteContext!.instituteId);
  const {data:rows,error}=await db().from('website_domains').select('*').eq('website_id',w.id).order('created_at',{ascending:true}); if(error)throw error;
  const domains=(rows??[]) as DomainRow[];const entitled=await customEntitled(req.instituteContext!.instituteId);
  const availability=await db().rpc('website_public_availability',{p_website_id:w.id});if(availability.error)throw availability.error;
  const effectiveHostname=effectivePrimary(w,domains,entitled);
  res.json({data:{default_domain_suffix:defaultWebsiteDomainSuffix(),default_hostname:defaultWebsiteHostname(w.slug),default_website_url:defaultWebsiteUrl(defaultWebsiteHostname(w.slug)),configured_primary_hostname:domains.find((d)=>d.is_primary)?.hostname??null,effective_primary_hostname:effectiveHostname,effective_primary_url:defaultWebsiteUrl(effectiveHostname),domains:domains.map((d)=>({id:d.id,hostname:d.hostname,registrable_domain:d.registrable_domain,status:d.status,is_primary:d.is_primary,verification_token:d.verification_token,verified:Boolean(d.ownership_verified_at),active:d.status==='active'&&Boolean(d.ownership_verified_at&&d.routing_verified_at&&d.ssl_ready_at),provider:safeProviderDetails(d),created_at:d.created_at,updated_at:d.updated_at,permitted_actions:{disconnect:d.status!=='disconnected'||d.provider_cleanup_pending,verify:d.status!=='disconnected'||d.provider_cleanup_pending}})),entitlement:{custom_domain_enabled:entitled},website_available:Boolean((availability.data as {available?:boolean})?.available)}});
});
websiteDomainsRouter.post('/domains', ...manageAuth, registrationLimit, async(req,res)=>{
  const parsed=registerSchema.safeParse(req.body);if(!parsed.success)throw new AppError(400,'WEBSITE_DOMAIN_INVALID','Provide a valid hostname');
  if(!provider.isConfigured())throw new AppError(503,'WEBSITE_DOMAIN_INTEGRATION_UNAVAILABLE','Custom domain provider integration is not configured');
  if(req.instituteContext!.instituteStatus!=='active')throw new AppError(403,'INSTITUTE_UNAVAILABLE','Only active institutes can manage a website');
  if(!await customEntitled(req.instituteContext!.instituteId))throw new AppError(403,'WEBSITE_CUSTOM_DOMAIN_UNAVAILABLE','An active subscription with the custom domain entitlement is required');
  let normalized;try{normalized=normalizeHostname(parsed.data.hostname);}catch(error){throw new AppError(400,'WEBSITE_DOMAIN_INVALID',error instanceof HostnameValidationError?error.message:'Invalid hostname');}
  const w=await website(req.instituteContext!.instituteId);const token=randomBytes(32).toString('base64url');
  const result=await db().rpc('register_website_domain',{p_website_id:w.id,p_actor_member_id:req.instituteContext!.memberId,p_hostname:normalized.hostname,p_registrable_domain:normalized.registrableDomain,p_token:token});
  if(result.error)mapRpc(result.error);
  const row=result.data as DomainRow;res.status(201).json({data:{domain:{id:row.id,hostname:row.hostname,status:row.status,is_primary:row.is_primary,provider:safeProviderDetails(row)}}});
});
websiteDomainsRouter.get('/domains/:domainId', ...listAuth, async(req,res)=>{
  const w=await website(req.instituteContext!.instituteId);const {data,error}=await db().from('website_domains').select('*').eq('website_id',w.id).eq('id',req.params.domainId).maybeSingle();if(error)throw error;if(!data)throw new AppError(404,'WEBSITE_DOMAIN_NOT_FOUND','Website domain was not found');
  const row=data as DomainRow;res.json({data:{domain:{id:row.id,hostname:row.hostname,registrable_domain:row.registrable_domain,status:row.status,is_primary:row.is_primary,verification_token:row.verification_token,provider:safeProviderDetails(row),created_at:row.created_at,updated_at:row.updated_at}}});
});
websiteDomainsRouter.post('/domains/:domainId/verify', ...manageAuth, verificationLimit, providerTeamVerificationLimit, async(req,res)=>{
  const instituteId=req.instituteContext!.instituteId;
  if(req.instituteContext!.instituteStatus!=='active')throw new AppError(403,'INSTITUTE_UNAVAILABLE','Only active institutes can manage a website');
  if(!await customEntitled(instituteId))throw new AppError(403,'WEBSITE_CUSTOM_DOMAIN_UNAVAILABLE','An active subscription with the custom domain entitlement is required');
  if(!provider.isConfigured())throw new AppError(503,'WEBSITE_DOMAIN_INTEGRATION_UNAVAILABLE','Custom domain provider integration is not configured');
  const w=await website(instituteId);
  const {data:loaded,error:loadError}=await db().from('website_domains').select('*').eq('website_id',w.id).eq('id',req.params.domainId).maybeSingle();
  if(loadError)throw loadError;if(!loaded)throw new AppError(404,'WEBSITE_DOMAIN_NOT_FOUND','Website domain was not found');
  let row=loaded as DomainRow;
  if(row.status==='disconnected')throw new AppError(409,'WEBSITE_DOMAIN_DISCONNECTED','Reconnect the hostname to create a fresh ownership challenge');
  if(!row.verification_token)throw new AppError(409,'WEBSITE_DOMAIN_VERIFICATION_UNAVAILABLE','A fresh ownership challenge is required');
  const verificationOperationId=randomUUID();

  if(!row.ownership_verified_at){
    if(!await ownershipTxtCheck(row.hostname,row.verification_token)){
      await db().from('website_domains').update({status:'pending_verification',last_checked_at:new Date().toISOString(),error_code:null}).eq('id',row.id).eq('provider_operation_id',row.provider_operation_id);
      const current=await db().from('website_domains').select('*').eq('id',row.id).single();if(current.error)throw current.error;row=current.data as DomainRow;
      res.json({data:{domain:{id:row.id,hostname:row.hostname,provider:safeProviderDetails(row)}}});return;
    }
    const verified=await db().from('website_domains').update({ownership_verified_at:new Date().toISOString(),status:'pending_dns',provider_operation_id:verificationOperationId,provider_operation_pending:true,error_code:null}).eq('id',row.id).eq('verification_token',row.verification_token).eq('provider_operation_id',row.provider_operation_id).eq('status','pending_verification').select('*').maybeSingle();
    if(verified.error)throw verified.error;if(!verified.data)throw new AppError(409,'WEBSITE_DOMAIN_CHANGED','The domain claim changed during verification; reload and retry');row=verified.data as DomainRow;
  }else{
    const marked=await db().from('website_domains').update({provider_operation_id:verificationOperationId,provider_operation_pending:true,last_checked_at:new Date().toISOString()}).eq('id',row.id).eq('provider_operation_id',row.provider_operation_id).neq('status','disconnected').select('*').maybeSingle();
    if(marked.error)throw marked.error;if(!marked.data)throw new AppError(409,'WEBSITE_DOMAIN_CHANGED','The domain claim changed during verification; reload and retry');row=marked.data as DomainRow;
  }

  try{
    let providerDomain=await provider.getProjectDomain(row.hostname);
    if(!providerDomain){
      try{providerDomain=await provider.addProjectDomain(row.hostname);}catch(error){
        if(error instanceof VercelProviderError&&error.code==='VERCEL_DOMAIN_CONFLICT')providerDomain=await provider.getProjectDomain(row.hostname);
        else throw error;
      }
    }
    if(!providerDomain||providerDomain.name.toLowerCase()!==row.hostname||!projectAssociationIsValid(providerDomain.projectId))throw new VercelProviderError('VERCEL_PROJECT_ASSOCIATION_INVALID',409);
    let providerVerified=providerDomain.verified;
    const challenges=providerDomain.verification;
    if(!providerVerified&&challenges.length&&challenges.every((challenge)=>challenge.type.toUpperCase()==='TXT')){
      const challengesReady=await Promise.all(challenges.map((challenge)=>providerTxtCheck(challenge.domain,challenge.value)));
      if(challengesReady.every(Boolean)){
        const result=await provider.verifyProjectDomain(row.hostname);
        if(result.name.toLowerCase()!==row.hostname||!projectAssociationIsValid(result.projectId))throw new VercelProviderError('VERCEL_PROJECT_ASSOCIATION_INVALID',409);
        providerDomain=result;providerVerified=result.verified;
      }
    }
    const config=await provider.getDomainConfig(row.hostname);
    const routingReady=providerVerified&&projectAssociationIsValid(providerDomain.projectId)&&!config.misconfigured&&(config.configuredBy==='A'||config.configuredBy==='CNAME');
    const tlsReady=routingReady?await httpsCheck(row.hostname):false;
    const now=new Date().toISOString();
    const providerDns=providerInstructions(row,config,providerDomain.verification);
    const status=!providerVerified?'pending_verification':!routingReady?'pending_dns':!tlsReady?'provisioning_ssl':'active';
    const updated=await db().from('website_domains').update({status,provider_domain_id:providerDomain.name,provider_verified_at:providerVerified?now:null,routing_verified_at:routingReady?now:null,ssl_ready_at:tlsReady?now:null,provider_verification:providerDomain.verification,provider_dns_instructions:providerDns,provider_operation_pending:false,last_checked_at:now,error_code:null,updated_at:now}).eq('id',row.id).eq('provider_operation_id',row.provider_operation_id).eq('status',row.status).select('*').maybeSingle();
    if(updated.error)throw updated.error;
    if(!updated.data){
      const current=await db().from('website_domains').select('*').eq('id',row.id).maybeSingle();
      if(current.data){const stale=current.data as DomainRow;if(stale.status==='disconnected'&&stale.provider_cleanup_pending){await provider.removeProjectDomain(row.hostname);await db().from('website_domains').update({provider_domain_id:null,provider_cleanup_pending:false,provider_operation_pending:false,error_code:null,updated_at:new Date().toISOString()}).eq('id',row.id).eq('provider_operation_id',stale.provider_operation_id).eq('status','disconnected');}}
      throw new AppError(409,'WEBSITE_DOMAIN_CHANGED','The domain claim changed during verification; reload and retry');
    }
    row=updated.data as DomainRow;
    res.json({data:{domain:{id:row.id,hostname:row.hostname,is_primary:row.is_primary,provider:safeProviderDetails(row)}}});
  }catch(error){
    if(error instanceof AppError)throw error;
    const code=error instanceof VercelProviderError?error.code:'WEBSITE_DOMAIN_VERIFICATION_FAILED';
    await db().from('website_domains').update({status:'error',last_checked_at:new Date().toISOString(),error_code:code,provider_operation_pending:error instanceof VercelProviderError&&['VERCEL_TIMEOUT','VERCEL_UNAVAILABLE','VERCEL_RATE_LIMITED'].includes(error.code),updated_at:new Date().toISOString()}).eq('id',row.id).eq('provider_operation_id',row.provider_operation_id).neq('status','disconnected');
    providerErrorResponse(error,res);
  }
});
websiteDomainsRouter.put('/domains/primary', ...manageAuth, async(req,res)=>{
  const parsed=primarySchema.safeParse(req.body);if(!parsed.success)throw new AppError(400,'VALIDATION_ERROR','domain_id must be a domain UUID or null');
  const instituteId=req.instituteContext!.instituteId;const w=await website(instituteId);
  if(parsed.data.domain_id!==null&&!await customEntitled(instituteId))throw new AppError(403,'WEBSITE_CUSTOM_DOMAIN_UNAVAILABLE','An active subscription with the custom domain entitlement is required');
  const result=await db().rpc('select_website_primary_domain',{p_website_id:w.id,p_actor_member_id:req.instituteContext!.memberId,p_domain_id:parsed.data.domain_id});if(result.error)mapRpc(result.error);
  const effectiveHostname=parsed.data.domain_id?(result.data as DomainRow).hostname:defaultWebsiteHostname(w.slug);
  res.json({data:{configured_primary_hostname:(result.data as DomainRow|null)?.hostname??null,effective_primary_hostname:effectiveHostname,effective_primary_url:defaultWebsiteUrl(effectiveHostname)}});
});
websiteDomainsRouter.delete('/domains/:domainId', ...manageAuth, async(req,res)=>{
  const w=await website(req.instituteContext!.instituteId);const existing=await db().from('website_domains').select('*').eq('website_id',w.id).eq('id',req.params.domainId).maybeSingle();if(existing.error)throw existing.error;if(!existing.data)throw new AppError(404,'WEBSITE_DOMAIN_NOT_FOUND','Website domain was not found');
  let row=existing.data as DomainRow;
  if(row.status!=='disconnected'){
    const result=await db().rpc('disconnect_website_domain',{p_website_id:w.id,p_actor_member_id:req.instituteContext!.memberId,p_domain_id:req.params.domainId});if(result.error)mapRpc(result.error);row=result.data as DomainRow;
  }
  if(!row.provider_cleanup_pending){res.json({data:{domain:{id:row.id,hostname:row.hostname,status:'disconnected',cleanup_pending:false}}});return;}
  if(!provider.isConfigured()){res.json({data:{domain:{id:row.id,hostname:row.hostname,status:'disconnected',cleanup_pending:true,error_code:'VERCEL_INTEGRATION_UNAVAILABLE'}}});return;}
  try{
    await provider.removeProjectDomain(row.hostname);
    const remaining=await provider.getProjectDomain(row.hostname);
    if(remaining){await provider.removeProjectDomain(row.hostname);if(await provider.getProjectDomain(row.hostname)){res.json({data:{domain:{id:row.id,hostname:row.hostname,status:'disconnected',cleanup_pending:true,error_code:'VERCEL_DOMAIN_REMOVAL_UNCONFIRMED'}}});return;}}
    const completed=await db().from('website_domains').update({provider_domain_id:null,provider_cleanup_pending:false,provider_verification:'[]',provider_dns_instructions:'[]',provider_verified_at:null,error_code:null,updated_at:new Date().toISOString()}).eq('id',row.id).eq('provider_operation_id',row.provider_operation_id).eq('status','disconnected').select('id,hostname,status,provider_cleanup_pending').maybeSingle();
    if(completed.error)throw completed.error;
    res.json({data:{domain:completed.data??{id:row.id,hostname:row.hostname,status:'disconnected',cleanup_pending:true}}});
  }catch(error){
    if(error instanceof VercelProviderError){await db().from('website_domains').update({error_code:error.code,last_checked_at:new Date().toISOString(),updated_at:new Date().toISOString()}).eq('id',row.id).eq('provider_operation_id',row.provider_operation_id).eq('status','disconnected');res.json({data:{domain:{id:row.id,hostname:row.hostname,status:'disconnected',cleanup_pending:true,error_code:error.code}}});return;}
    throw error;
  }
});
return websiteDomainsRouter;
};
export const websiteDomainsRouter=createWebsiteDomainsRouter();

export const publicWebsiteResolutionRouter = Router();
const resolverLimit=rateLimit({windowMs:60_000,max:120,getKey:(req)=>`website-resolve:${req.ip??'unknown'}`});
publicWebsiteResolutionRouter.get('/resolve',resolverLimit,async(req,res)=>{
  res.set('Cache-Control','no-store, max-age=0');
  res.set('Pragma','no-cache');
  let requested;try{requested=normalizeHostname(req.query.hostname,{allowReserved:true,allowLocalDevelopmentHost:true}).hostname;}catch{throw new AppError(404,'WEBSITE_NOT_FOUND','Website not found');}
  const base=defaultWebsiteHostname('site').slice('site.'.length);
  type ResolvedWebsite = {id:string;slug:string;institute_id:string};
  let found: ResolvedWebsite|null=null;let isCustom=false;
  if(requested.endsWith(`.${base}`)){
    const slug=requested.slice(0,-(`.${base}`).length);if(!slug||slug.includes('.')||reservedWebsiteSlugs.has(slug)||! /^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$/.test(slug))throw new AppError(404,'WEBSITE_NOT_FOUND','Website not found');
    const {data,error}=await db().from('institute_websites').select('id,slug,institute_id').eq('slug',slug).maybeSingle();if(error)throw error;found=data as ResolvedWebsite|null;
  }else{
    const {data,error}=await db().from('website_domains').select('website_id,hostname,status,ownership_verified_at,routing_verified_at,ssl_ready_at,is_primary').eq('hostname',requested).eq('status','active').not('ownership_verified_at','is',null).not('routing_verified_at','is',null).not('ssl_ready_at','is',null).maybeSingle();if(error)throw error;
    if(data){const {data:w,error:websiteError}=await db().from('institute_websites').select('id,slug,institute_id').eq('id',data.website_id).maybeSingle();if(websiteError)throw websiteError;if(w){found=w as ResolvedWebsite;isCustom=true;}}
  }
  if(!found)throw new AppError(404,'WEBSITE_NOT_FOUND','Website not found');
  const availability=await db().rpc('website_public_availability',{p_website_id:found.id});if(availability.error)throw availability.error;
  const availabilityData=availability.data as {available?:boolean;reason?:string|null}|null;
  if(!availabilityData?.available){
    if(availabilityData?.reason==='subscription_unavailable'){
      const effective=await subscriptionsService.resolveEffectiveForInstitute(found.institute_id);
      if(effective?.access_mode==='read_only')throw websiteTemporarilyUnavailable();
    }
    throw new AppError(404,'WEBSITE_NOT_FOUND','Website not found');
  }
  const snapshot=await subscriptionsService.resolveEffectiveForInstitute(found.institute_id);const customEntitled=Boolean(snapshot?.entitlements.some((e)=>e.feature_key==='website.custom_domain'&&e.is_enabled));
  const primary=await resolveEffectivePrimaryHostname({websiteId:found.id,instituteId:found.institute_id,slug:found.slug});
  if(isCustom&&!customEntitled)throw new AppError(404,'WEBSITE_NOT_FOUND','Website not found');
  res.json({data:{slug:found.slug,requested_hostname:requested,primary_hostname:primary,primary_url:defaultWebsiteUrl(primary),redirect_required:requested!==primary}});
});
