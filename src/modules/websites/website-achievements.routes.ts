import { Router } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { userDb } from '../../config/db.js';
import { AppError } from '../../middleware/error.middleware.js';
import { requireInstituteAuth } from '../../middleware/institute-auth.middleware.js';
import { requireInstituteContext } from '../../middleware/institute-context.middleware.js';
import { requireInstitutePermission } from '../../middleware/institute-rbac.middleware.js';

type Db=SupabaseClient;
const dbFor=(token:string):Db=>userDb(token) as unknown as Db;
const router=Router({mergeParams:true});
const querySchema=z.object({limit:z.coerce.number().int().min(1).max(100).default(50),offset:z.coerce.number().int().min(0).default(0)}).strict();

router.get('/achievements/eligible',requireInstituteAuth,requireInstituteContext,requireInstitutePermission('website.content.read'),requireInstitutePermission('academic.achievements.read'),async(req,res)=>{
 const query=querySchema.safeParse(req.query);if(!query.success)throw new AppError(400,'VALIDATION_ERROR','Invalid achievement pagination');
 const db=dbFor(req.instituteAuth!.accessToken),instituteId=req.instituteContext!.instituteId;
 const {data:website,error:websiteError}=await db.from('institute_websites').select('id').eq('institute_id',instituteId).maybeSingle();
 if(websiteError)throw websiteError;if(!website)throw new AppError(404,'WEBSITE_NOT_CONFIGURED','Initialize the website first');
 const {data,error}=await db.rpc('list_website_eligible_achievements',{p_website_id:website.id,p_limit:query.data.limit,p_offset:query.data.offset});
 if(error){if(error.code==='P0002')throw new AppError(404,'WEBSITE_NOT_CONFIGURED','Initialize the website first');if(error.code==='42501')throw new AppError(403,'PERMISSION_DENIED','Website and achievement read permissions are required');if(error.code==='22023')throw new AppError(400,'VALIDATION_ERROR','Invalid achievement pagination');throw error;}
 res.json({data});
});

export const websiteAchievementsRouter=router;
