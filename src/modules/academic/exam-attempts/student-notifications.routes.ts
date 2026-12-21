import { Router } from 'express';
import { z } from 'zod';
import { userDb } from '../../../config/db.js';
import { requireStudentAuth } from '../../../middleware/student-auth.middleware.js';
import { AppError } from '../../../middleware/error.middleware.js';
import { resolveStudentInstituteContext } from '../../../middleware/student-institute-context.middleware.js';

const uuid = z.uuid();
const listSchema = z.object({ limit: z.coerce.number().int().min(1).max(100).default(30), offset: z.coerce.number().int().min(0).default(0), unread_only: z.enum(['true','false']).default('false') }).strict();
const idsSchema = z.object({ notification_ids: z.array(uuid).min(1).max(100) }).strict();

export const createStudentNotificationsRouter = () => {
  const router = Router(); router.use(requireStudentAuth);
  const authorizedRows=async(rows:Array<{id:string;institute_id:string;student_id:string|null}>,authId:string)=>{
    const cache=new Map<string,string|null>();const allowed:string[]=[];
    for(const row of rows){if(!row.student_id)continue;let profileId=cache.get(row.institute_id);if(profileId===undefined){try{profileId=(await resolveStudentInstituteContext(authId,row.institute_id)).studentId;}catch{profileId=null;}cache.set(row.institute_id,profileId);}if(profileId===row.student_id)allowed.push(row.id);}
    return allowed;
  };
  router.get('/',async(req,res)=>{
    const query=listSchema.parse(req.query); const db=userDb(req.studentAuth!.accessToken);
    let q=db.from('institute_notifications').select('id,institute_id,student_id,notification_type,title,message,action_data,read_at,created_at,expires_at').not('student_id','is',null).order('created_at',{ascending:false});if(query.unread_only==='true')q=q.is('read_at',null);
    const {data,error}=await q;
    if(error)throw new AppError(500,'NOTIFICATIONS_LIST_FAILED','Unable to load notifications');
    const ids=new Set(await authorizedRows(data??[],req.studentAuth!.authId));const rows=(data??[]).filter(row=>ids.has(row.id));return res.status(200).json({data:{notifications:rows.slice(query.offset,query.offset+query.limit).map(({student_id:_studentId,...row})=>row)},pagination:{total:rows.length,limit:query.limit,offset:query.offset}});
  });
  router.get('/unread-count',async(req,res)=>{
    const {data,error}=await userDb(req.studentAuth!.accessToken).from('institute_notifications').select('id,institute_id,student_id').not('student_id','is',null).is('read_at',null);
    if(error)throw new AppError(500,'NOTIFICATIONS_COUNT_FAILED','Unable to count unread notifications');
    const allowed=new Set(await authorizedRows(data??[],req.studentAuth!.authId));return res.status(200).json({data:{unread_count:allowed.size}});
  });
  router.patch('/:notificationId/read',async(req,res)=>{
    const notificationId=uuid.parse(req.params.notificationId);
    const db=userDb(req.studentAuth!.accessToken);const {data:row,error:lookupError}=await db.from('institute_notifications').select('id,institute_id,student_id').eq('id',notificationId).not('student_id','is',null).maybeSingle();if(lookupError)throw new AppError(500,'NOTIFICATION_UPDATE_FAILED','Unable to update notification');if(!row||!(await authorizedRows([row],req.studentAuth!.authId)).length)throw new AppError(404,'NOTIFICATION_NOT_FOUND','Notification not found');const {data,error}=await db.from('institute_notifications').update({read_at:new Date().toISOString()}).eq('id',notificationId).select('id,read_at').maybeSingle();
    if(error)throw new AppError(500,'NOTIFICATION_UPDATE_FAILED','Unable to update notification');
    if(!data)throw new AppError(404,'NOTIFICATION_NOT_FOUND','Notification not found');
    return res.status(200).json({data:{notification:data}});
  });
  router.post('/read',async(req,res)=>{
    const {notification_ids}=idsSchema.parse(req.body);
    const db=userDb(req.studentAuth!.accessToken);const {data:rows,error:lookupError}=await db.from('institute_notifications').select('id,institute_id,student_id').in('id',notification_ids).not('student_id','is',null);if(lookupError)throw new AppError(500,'NOTIFICATION_UPDATE_FAILED','Unable to mark notifications as read');const ids=await authorizedRows(rows??[],req.studentAuth!.authId);const {data,error}=ids.length?await db.from('institute_notifications').update({read_at:new Date().toISOString()}).in('id',ids).is('read_at',null).select('id'):{data:[],error:null};
    if(error)throw new AppError(500,'NOTIFICATION_UPDATE_FAILED','Unable to mark notifications as read');
    return res.status(200).json({data:{updated_count:data?.length??0}});
  });
  router.post('/read-all',async(req,res)=>{
    const db=userDb(req.studentAuth!.accessToken);const {data:rows,error:lookupError}=await db.from('institute_notifications').select('id,institute_id,student_id').not('student_id','is',null).is('read_at',null);if(lookupError)throw new AppError(500,'NOTIFICATION_UPDATE_FAILED','Unable to mark notifications as read');const ids=await authorizedRows(rows??[],req.studentAuth!.authId);const {data,error}=ids.length?await db.from('institute_notifications').update({read_at:new Date().toISOString()}).in('id',ids).is('read_at',null).select('id'):{data:[],error:null};
    if(error)throw new AppError(500,'NOTIFICATION_UPDATE_FAILED','Unable to mark notifications as read');
    return res.status(200).json({data:{updated_count:data?.length??0}});
  });
  return router;
};
