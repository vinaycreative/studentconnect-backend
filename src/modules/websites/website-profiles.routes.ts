import { Router } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { userDb } from '../../config/db.js';
import { AppError } from '../../middleware/error.middleware.js';
import { requireInstituteAuth } from '../../middleware/institute-auth.middleware.js';
import { requireInstituteContext } from '../../middleware/institute-context.middleware.js';
import { requireInstitutePermission } from '../../middleware/institute-rbac.middleware.js';
import { requireActiveSubscription, requireFeatureEntitlement } from '../../middleware/subscription.middleware.js';
import { profileListQuerySchema, websiteBranchProfileSchema, websiteCourseProfileSchema, websiteFacultyProfileSchema } from './website-profiles.schema.js';
import { assertWebsiteAssetsEligible } from './website-assets.service.js';

type Db=SupabaseClient;
const dbFor=(token:string):Db=>userDb(token) as unknown as Db;
const router=Router({mergeParams:true});
const auth=[requireInstituteAuth,requireInstituteContext];
const editable=[...auth,requireActiveSubscription,requireFeatureEntitlement('website.enabled'),requireInstitutePermission('website.content.manage')];
const websiteFor=async(db:Db,instituteId:string)=>{const {data,error}=await db.from('institute_websites').select('id').eq('institute_id',instituteId).maybeSingle();if(error)throw error;if(!data)throw new AppError(404,'WEBSITE_NOT_CONFIGURED','Initialize the website first');return data.id as string;};
const mapError=(error:{code?:string;message?:string},resource:string):never=>{if(error.code==='23505')throw new AppError(409,`${resource.toUpperCase()}_CONFLICT`,'Website profile slug or identity is already in use');if(error.code==='23514'||error.code==='22023'||error.code==='22P02')throw new AppError(400,'WEBSITE_PROFILE_INVALID','Website profile violates a validation rule');if(error.code==='23503')throw new AppError(409,'WEBSITE_PROFILE_REFERENCE_CONFLICT','Website profile is referenced or an operational relationship is invalid');if(error.code==='42501')throw new AppError(403,'PERMISSION_DENIED','Website profile permission required');throw error;};
const expectedRevision=z.coerce.number().int().positive();
type OperationalSummary=Record<string,string|number|null|boolean>;
const uuid=z.uuid();
const resourceId=(value:unknown)=>{const parsed=uuid.safeParse(value);if(!parsed.success)throw new AppError(400,'VALIDATION_ERROR','Invalid operational record ID');return parsed.data;};
const deleteHandler=(type:'course'|'faculty'|'branch')=>async(req:Parameters<Parameters<typeof router.delete>[1]>[0],res:Parameters<Parameters<typeof router.delete>[1]>[1])=>{
 const revision=expectedRevision.safeParse(req.query.expected_revision);if(!revision.success)throw new AppError(400,'VALIDATION_ERROR','expected_revision is required');
 const db=dbFor(req.instituteAuth!.accessToken),instituteId=req.instituteContext!.instituteId,websiteId=await websiteFor(db,instituteId);
 const sourceId=resourceId(req.params[type==='course'?'courseId':type==='faculty'?'professorId':'branchId']);
 const table=type==='course'?'website_courses':type==='faculty'?'website_faculty':'website_branches';
 const sourceColumn=type==='course'?'course_id':type==='faculty'?'professor_id':'branch_id';
 const {data:profile,error:profileError}=await db.from(table).select('id').eq('website_id',websiteId).eq(sourceColumn,sourceId).maybeSingle();if(profileError)throw profileError;if(!profile)throw new AppError(404,'WEBSITE_PROFILE_NOT_FOUND','Website profile not found');
 const {data,error}=await db.rpc('remove_website_profile',{p_website_id:websiteId,p_profile_type:type,p_profile_id:profile.id,p_expected_revision:revision.data});
 if(error){if(error.message.includes('WEBSITE_DRAFT_REVISION_CONFLICT'))throw new AppError(409,'WEBSITE_DRAFT_REVISION_CONFLICT','Website draft changed; reload before removing this profile');if(error.message.includes('PROFILE_REFERENCED_BY_DRAFT'))throw new AppError(409,'PROFILE_REFERENCED_BY_DRAFT','Remove this profile from website sections before deleting it');if(error.code==='P0002')throw new AppError(404,'WEBSITE_PROFILE_NOT_FOUND','Website profile not found');mapError(error,'website_profile');}
 res.json({data});
};

const listOperational=async(db:Db,tableName:'academic_courses'|'institute_professors'|'institute_branches',instituteId:string,query:ReturnType<typeof profileListQuerySchema.parse>,columns:string)=>{
 let q=db.from(tableName).select(columns,{count:'exact'}).eq('institute_id',instituteId).order('created_at',{ascending:false}).range(query.offset,query.offset+query.limit-1);
 if(query.search)q=q.ilike(tableName==='academic_courses'?'name':tableName==='institute_branches'?'name':'professor_code',`%${query.search}%`);
 const {data,error,count}=await q;if(error)throw error;return{data:(data??[]) as unknown as OperationalSummary[],count:count??0};
};
const courseBranchMap=async(db:Db,instituteId:string,courses:Array<Record<string,string|number|null|boolean>>)=>{
 const ids=courses.map((course)=>String(course.id));if(!ids.length)return new Map<string,string[]>();
 const [{data:branches,error:branchError},{data:links,error:linkError}]=await Promise.all([
  db.from('institute_branches').select('id').eq('institute_id',instituteId).eq('status','active'),
  db.from('academic_course_branches').select('course_id,branch_id').eq('institute_id',instituteId).in('course_id',ids),
 ]);if(branchError)throw branchError;if(linkError)throw linkError;
 const active=new Set((branches??[]).map((branch)=>branch.id));const selected=new Map<string,string[]>();for(const link of links??[])if(active.has(link.branch_id)){const current=selected.get(link.course_id)??[];current.push(link.branch_id);selected.set(link.course_id,current);}
 return new Map(courses.map((course)=>[String(course.id),course.branch_availability_type==='all'?(branches??[]).map((branch)=>branch.id):selected.get(String(course.id))??[]]));
};

router.get('/courses',...auth,requireInstitutePermission('website.content.read'),async(req,res)=>{
 const parsed=profileListQuerySchema.safeParse(req.query);if(!parsed.success)throw new AppError(400,'VALIDATION_ERROR','Invalid list filters');
 const db=dbFor(req.instituteAuth!.accessToken),instituteId=req.instituteContext!.instituteId,websiteId=await websiteFor(db,instituteId);
 const operational=await listOperational(db,'academic_courses',instituteId,parsed.data,'id,name,description,duration_value,duration_unit,status,branch_availability_type,created_at');
 const availability=await courseBranchMap(db,instituteId,operational.data);
 const ids=operational.data.map((item)=>item.id as string);const {data:profiles,error}=ids.length?await db.from('website_courses').select('*').eq('website_id',websiteId).in('course_id',ids):{data:[],error:null};if(error)throw error;
 const byId=new Map((profiles??[]).map((profile)=>[profile.course_id,profile]));
 const items=operational.data.map((course)=>({course:{id:course.id,name:course.name,description:course.description,duration_value:course.duration_value,duration_unit:course.duration_unit,status:course.status,branch_availability_type:course.branch_availability_type},available_branch_ids:availability.get(String(course.id))??[],configured:Boolean(byId.get(course.id as string)),profile:byId.get(course.id as string)??null,eligible:course.status==='active'}));
 res.json({data:{courses:items},pagination:{limit:parsed.data.limit,offset:parsed.data.offset,total:operational.count}});
});
router.get('/courses/:courseId',...auth,requireInstitutePermission('website.content.read'),async(req,res)=>{
 const db=dbFor(req.instituteAuth!.accessToken),instituteId=req.instituteContext!.instituteId,websiteId=await websiteFor(db,instituteId),id=resourceId(req.params.courseId);
 const [{data:course,error:courseError},{data:profile,error:profileError}]=await Promise.all([db.from('academic_courses').select('id,name,description,duration_value,duration_unit,status,branch_availability_type').eq('institute_id',instituteId).eq('id',id).maybeSingle(),db.from('website_courses').select('*').eq('website_id',websiteId).eq('course_id',id).maybeSingle()]);if(courseError)throw courseError;if(profileError)throw profileError;if(!course)throw new AppError(404,'COURSE_NOT_FOUND','Course not found');
 const availability=await courseBranchMap(db,instituteId,[course as unknown as Record<string,string|number|null|boolean>]);res.json({data:{course,available_branch_ids:availability.get(id)??[],configured:Boolean(profile),profile,eligible:course.status==='active'}});
});
router.put('/courses/:courseId',...editable,async(req,res)=>{
 const parsed=websiteCourseProfileSchema.safeParse(req.body);if(!parsed.success)throw new AppError(400,'WEBSITE_COURSE_PROFILE_INVALID','Invalid course profile');
 const db=dbFor(req.instituteAuth!.accessToken),instituteId=req.instituteContext!.instituteId,websiteId=await websiteFor(db,instituteId),id=resourceId(req.params.courseId);
 const {data:course,error:courseError}=await db.from('academic_courses').select('id,name,status').eq('institute_id',instituteId).eq('id',id).maybeSingle();if(courseError)throw courseError;if(!course)throw new AppError(404,'COURSE_NOT_FOUND','Course not found');if(parsed.data.is_visible&&course.status!=='active')throw new AppError(409,'COURSE_NOT_ELIGIBLE','Inactive or archived courses cannot be visible');
 if(parsed.data.cover_asset_id)await assertWebsiteAssetsEligible({instituteId,websiteId,references:[{id:parsed.data.cover_asset_id,usage:'course_cover'}]});
 if(parsed.data.seo.social_image_asset_id)await assertWebsiteAssetsEligible({instituteId,websiteId,references:[{id:parsed.data.seo.social_image_asset_id,usage:'social_share'}]});
 let slug=parsed.data.slug??String(course.name).toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').replace(/-+$/g,'').slice(0,100);if(!slug)slug='course';if(['about','courses','faculty','achievements','contact','admin','api','assets'].includes(slug))slug=`${slug}-course`;
 const {data,error}=await db.from('website_courses').upsert({institute_id:instituteId,website_id:websiteId,course_id:id,...parsed.data,slug},{onConflict:'website_id,course_id'}).select('*').single();if(error)mapError(error,'website_course');res.json({data});
});
router.delete('/courses/:courseId',...editable,deleteHandler('course'));

router.get('/faculty',...auth,requireInstitutePermission('website.content.read'),async(req,res)=>{
 const parsed=profileListQuerySchema.safeParse(req.query);if(!parsed.success)throw new AppError(400,'VALIDATION_ERROR','Invalid list filters');const db=dbFor(req.instituteAuth!.accessToken),instituteId=req.instituteContext!.instituteId,websiteId=await websiteFor(db,instituteId);
 const operational=await listOperational(db,'institute_professors',instituteId,parsed.data,'id,professor_code,status,qualifications,teaching_experience_months,created_at');const ids=operational.data.map((item)=>item.id as string);const {data:profiles,error}=ids.length?await db.from('website_faculty').select('*').eq('website_id',websiteId).is('removed_at',null).in('professor_id',ids):{data:[],error:null};if(error)throw error;const byId=new Map((profiles??[]).map((profile)=>[profile.professor_id,profile]));
 res.json({data:{faculty:operational.data.map((professor)=>({professor:{id:professor.id,professor_code:professor.professor_code,status:professor.status,qualifications:professor.qualifications,teaching_experience_months:professor.teaching_experience_months},configured:Boolean(byId.get(professor.id as string)),profile:byId.get(professor.id as string)??null,eligible:professor.status==='active'}))},pagination:{limit:parsed.data.limit,offset:parsed.data.offset,total:operational.count}});
});
router.get('/faculty/:professorId',...auth,requireInstitutePermission('website.content.read'),async(req,res)=>{
 const db=dbFor(req.instituteAuth!.accessToken),instituteId=req.instituteContext!.instituteId,websiteId=await websiteFor(db,instituteId),id=resourceId(req.params.professorId);const [{data:professor,error:pErr},{data:profile,error:fErr}]=await Promise.all([db.from('institute_professors').select('id,professor_code,status,qualifications,teaching_experience_months').eq('institute_id',instituteId).eq('id',id).maybeSingle(),db.from('website_faculty').select('*').eq('website_id',websiteId).eq('professor_id',id).is('removed_at',null).maybeSingle()]);if(pErr)throw pErr;if(fErr)throw fErr;if(!professor)throw new AppError(404,'PROFESSOR_NOT_FOUND','Professor not found');res.json({data:{professor,configured:Boolean(profile),profile,eligible:professor.status==='active'}});
});
router.put('/faculty/:professorId',...editable,async(req,res)=>{
 const parsed=websiteFacultyProfileSchema.safeParse(req.body);if(!parsed.success)throw new AppError(400,'WEBSITE_FACULTY_PROFILE_INVALID','Invalid faculty profile');const db=dbFor(req.instituteAuth!.accessToken),instituteId=req.instituteContext!.instituteId,websiteId=await websiteFor(db,instituteId),id=resourceId(req.params.professorId);const {data:professor,error:pErr}=await db.from('institute_professors').select('id,status').eq('institute_id',instituteId).eq('id',id).maybeSingle();if(pErr)throw pErr;if(!professor)throw new AppError(404,'PROFESSOR_NOT_FOUND','Professor not found');if(parsed.data.is_visible&&professor.status!=='active')throw new AppError(409,'PROFESSOR_NOT_ELIGIBLE','Inactive or archived professors cannot be visible');
 if(parsed.data.consent_action==='confirm'&&!req.instituteRbac?.permissions.includes('website.consent.manage'))throw new AppError(403,'PERMISSION_DENIED','Faculty consent permission required');
 if(parsed.data.photo_asset_id)await assertWebsiteAssetsEligible({instituteId,websiteId,references:[{id:parsed.data.photo_asset_id,usage:'faculty_photo'}]});
 if(parsed.data.is_visible&&!parsed.data.consent_action){const {data:prior}=await db.from('website_faculty').select('consent_confirmed_at,consent_withdrawn_at').eq('website_id',websiteId).eq('professor_id',id).maybeSingle();if(!prior?.consent_confirmed_at||prior.consent_withdrawn_at)throw new AppError(409,'FACULTY_CONSENT_REQUIRED','Explicit current faculty approval is required before visibility');}
 const {consent_action,...profileInput}=parsed.data;const row={institute_id:instituteId,website_id:websiteId,professor_id:id,...profileInput,removed_at:null};
 const {data:created,error}=await db.from('website_faculty').upsert({...row,is_visible:consent_action==='confirm'?false:row.is_visible},{onConflict:'website_id,professor_id'}).select('*').single();if(error)mapError(error,'website_faculty');let data=created;
 if(consent_action==='confirm'){const {data:approved,error:approvalError}=await db.from('website_faculty').update({consent_confirmed_at:new Date().toISOString(),consent_confirmed_by:req.instituteContext!.memberId,consent_withdrawn_at:null,is_visible:row.is_visible}).eq('website_id',websiteId).eq('professor_id',id).select('*').single();if(approvalError)mapError(approvalError,'website_faculty');data=approved;}
 res.json({data});
});
router.delete('/faculty/:professorId/consent',...auth,requireInstitutePermission('website.consent.manage'),async(req,res)=>{
 const db=dbFor(req.instituteAuth!.accessToken),instituteId=req.instituteContext!.instituteId,websiteId=await websiteFor(db,instituteId);const {data,error}=await db.rpc('withdraw_website_faculty_consent',{p_website_id:websiteId,p_professor_id:resourceId(req.params.professorId)});if(error){if(error.code==='P0002')throw new AppError(404,'WEBSITE_PROFILE_NOT_FOUND','Faculty profile not found');mapError(error,'website_faculty');}res.json({data});
});
router.delete('/faculty/:professorId',...editable,deleteHandler('faculty'));

router.get('/branches',...auth,requireInstitutePermission('website.content.read'),async(req,res)=>{
 const parsed=profileListQuerySchema.safeParse(req.query);if(!parsed.success)throw new AppError(400,'VALIDATION_ERROR','Invalid list filters');const db=dbFor(req.instituteAuth!.accessToken),instituteId=req.instituteContext!.instituteId,websiteId=await websiteFor(db,instituteId);const operational=await listOperational(db,'institute_branches',instituteId,parsed.data,'id,code,name,address,city,state,postal_code,status,created_at');const ids=operational.data.map((item)=>item.id as string);const {data:profiles,error}=ids.length?await db.from('website_branches').select('*').eq('website_id',websiteId).in('branch_id',ids):{data:[],error:null};if(error)throw error;const byId=new Map((profiles??[]).map((profile)=>[profile.branch_id,profile]));res.json({data:{branches:operational.data.map((branch)=>({branch,configured:Boolean(byId.get(branch.id as string)),profile:byId.get(branch.id as string)??null,eligible:branch.status==='active'}))},pagination:{limit:parsed.data.limit,offset:parsed.data.offset,total:operational.count}});
});
router.get('/branches/:branchId',...auth,requireInstitutePermission('website.content.read'),async(req,res)=>{
 const db=dbFor(req.instituteAuth!.accessToken),instituteId=req.instituteContext!.instituteId,websiteId=await websiteFor(db,instituteId),id=resourceId(req.params.branchId);const [{data:branch,error:bErr},{data:profile,error:pErr}]=await Promise.all([db.from('institute_branches').select('id,code,name,address,city,state,postal_code,status').eq('institute_id',instituteId).eq('id',id).maybeSingle(),db.from('website_branches').select('*').eq('website_id',websiteId).eq('branch_id',id).maybeSingle()]);if(bErr)throw bErr;if(pErr)throw pErr;if(!branch)throw new AppError(404,'BRANCH_NOT_FOUND','Branch not found');res.json({data:{branch,configured:Boolean(profile),profile,eligible:branch.status==='active'}});
});
router.put('/branches/:branchId',...editable,async(req,res)=>{
 const parsed=websiteBranchProfileSchema.safeParse(req.body);if(!parsed.success)throw new AppError(400,'WEBSITE_BRANCH_PROFILE_INVALID','Invalid branch profile');const db=dbFor(req.instituteAuth!.accessToken),instituteId=req.instituteContext!.instituteId,websiteId=await websiteFor(db,instituteId),id=resourceId(req.params.branchId);const {data:branch,error:bErr}=await db.from('institute_branches').select('id,status').eq('institute_id',instituteId).eq('id',id).maybeSingle();if(bErr)throw bErr;if(!branch)throw new AppError(404,'BRANCH_NOT_FOUND','Branch not found');if(parsed.data.is_visible&&branch.status!=='active')throw new AppError(409,'BRANCH_NOT_ELIGIBLE','Inactive or archived branches cannot be visible');if(parsed.data.cover_asset_id)await assertWebsiteAssetsEligible({instituteId,websiteId,references:[{id:parsed.data.cover_asset_id,usage:'branch_cover'}]});const {data,error}=await db.from('website_branches').upsert({institute_id:instituteId,website_id:websiteId,branch_id:id,...parsed.data},{onConflict:'website_id,branch_id'}).select('*').single();if(error)mapError(error,'website_branch');res.json({data});
});
router.delete('/branches/:branchId',...editable,deleteHandler('branch'));

export const websiteProfilesRouter=router;
