import { Router } from 'express';
import { z } from 'zod';
import { userDb } from '../../../config/db.js';
import { requireStudentAuth } from '../../../middleware/student-auth.middleware.js';
import { AppError } from '../../../middleware/error.middleware.js';

const uuid = z.uuid();
const listSchema = z.object({ limit: z.coerce.number().int().min(1).max(100).default(30), offset: z.coerce.number().int().min(0).default(0), unread_only: z.enum(['true','false']).default('false') }).strict();
const idsSchema = z.object({ notification_ids: z.array(uuid).min(1).max(100) }).strict();

export const createStudentNotificationsRouter = () => {
  const router = Router(); router.use(requireStudentAuth);
  router.get('/',async(req,res)=>{
    const query=listSchema.parse(req.query); const db=userDb(req.studentAuth!.accessToken);
    let q=db.from('institute_notifications').select('id,institute_id,notification_type,title,message,action_data,read_at,created_at,expires_at',{count:'exact'}).not('student_id','is',null).order('created_at',{ascending:false}).range(query.offset,query.offset+query.limit-1);
    if(query.unread_only==='true')q=q.is('read_at',null);
    const {data,count,error}=await q;
    if(error)throw new AppError(500,'NOTIFICATIONS_LIST_FAILED','Unable to load notifications');
    return res.status(200).json({data:{notifications:data??[]},pagination:{total:count??0,limit:query.limit,offset:query.offset}});
  });
  router.get('/unread-count',async(req,res)=>{
    const {count,error}=await userDb(req.studentAuth!.accessToken).from('institute_notifications').select('id',{count:'exact',head:true}).not('student_id','is',null).is('read_at',null);
    if(error)throw new AppError(500,'NOTIFICATIONS_COUNT_FAILED','Unable to count unread notifications');
    return res.status(200).json({data:{unread_count:count??0}});
  });
  router.patch('/:notificationId/read',async(req,res)=>{
    const notificationId=uuid.parse(req.params.notificationId);
    const {data,error}=await userDb(req.studentAuth!.accessToken).from('institute_notifications').update({read_at:new Date().toISOString()}).eq('id',notificationId).not('student_id','is',null).select('id,read_at').maybeSingle();
    if(error)throw new AppError(500,'NOTIFICATION_UPDATE_FAILED','Unable to update notification');
    if(!data)throw new AppError(404,'NOTIFICATION_NOT_FOUND','Notification not found');
    return res.status(200).json({data:{notification:data}});
  });
  router.post('/read',async(req,res)=>{
    const {notification_ids}=idsSchema.parse(req.body);
    const {data,error}=await userDb(req.studentAuth!.accessToken).from('institute_notifications').update({read_at:new Date().toISOString()}).in('id',notification_ids).not('student_id','is',null).is('read_at',null).select('id');
    if(error)throw new AppError(500,'NOTIFICATION_UPDATE_FAILED','Unable to mark notifications as read');
    return res.status(200).json({data:{updated_count:data?.length??0}});
  });
  router.post('/read-all',async(req,res)=>{
    const {data,error}=await userDb(req.studentAuth!.accessToken).from('institute_notifications').update({read_at:new Date().toISOString()}).not('student_id','is',null).is('read_at',null).select('id');
    if(error)throw new AppError(500,'NOTIFICATION_UPDATE_FAILED','Unable to mark notifications as read');
    return res.status(200).json({data:{updated_count:data?.length??0}});
  });
  return router;
};
