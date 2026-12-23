import { z } from 'zod';

const text=(max:number)=>z.string().trim().max(max);
const seoText=(max:number)=>z.string().trim().max(max).refine((value)=>!/<\s*\/?\s*[a-z][^>]*>/i.test(value),'HTML markup is not supported').transform((value)=>value||null).nullable().optional();
export const courseSlugSchema=z.string().trim().toLowerCase().min(3).max(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).refine((slug)=>!['about','courses','faculty','achievements','contact','admin','api','assets'].includes(slug),'Reserved course slug');
const marketingPrice=z.number().finite().nonnegative().multipleOf(0.01);
export const websiteCourseProfileSchema=z.object({slug:courseSlugSchema.optional(),short_description:text(280),description:text(5000),eligibility:text(2000),highlights:z.array(z.object({title:z.string().trim().min(1).max(120),description:text(500)}).strict()).max(20),cover_asset_id:z.uuid().nullable(),price_display_mode:z.enum(['hidden','starting_from','fixed']),display_price:marketingPrice.nullable(),seo:z.object({title:seoText(180),description:seoText(320),social_image_asset_id:z.uuid().nullable().optional()}).strict(),is_visible:z.boolean(),display_order:z.number().int().nonnegative().max(100000)}).strict().superRefine((profile,ctx)=>{
 if(profile.price_display_mode==='hidden'&&profile.display_price!==null)ctx.addIssue({code:'custom',path:['display_price'],message:'Hidden price must be null'});
 if(profile.price_display_mode!=='hidden'&&profile.display_price===null)ctx.addIssue({code:'custom',path:['display_price'],message:'Visible marketing price is required'});
});
export const websiteFacultyProfileSchema=z.object({display_name:z.string().trim().min(1).max(180),designation:text(180),qualification:text(1000),experience_years:z.number().int().nonnegative().max(80).nullable(),specializations:z.array(z.string().trim().min(1).max(100)).max(20),biography:text(5000),photo_asset_id:z.uuid().nullable(),is_visible:z.boolean(),display_order:z.number().int().nonnegative().max(100000),consent_action:z.enum(['confirm']).optional()}).strict();
const phone=z.string().trim().regex(/^\+?[0-9][0-9 ()-]{5,39}$/).nullable();
const safeUrl=z.string().url().refine((value)=>['https:','http:'].includes(new URL(value).protocol));
const time=z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
const dayHours=z.object({closed:z.boolean(),open:time.nullable(),close:time.nullable()}).strict().superRefine((value,ctx)=>{if(value.closed&&(value.open!==null||value.close!==null))ctx.addIssue({code:'custom',message:'Closed days cannot have opening times'});if(!value.closed&&(value.open===null||value.close===null||value.open>=value.close))ctx.addIssue({code:'custom',message:'Open days require valid opening and closing times'});});
export const websiteBranchProfileSchema=z.object({description:text(5000),public_phone:phone,public_email:z.string().email().nullable(),whatsapp_number:phone,opening_hours:z.partialRecord(z.enum(['monday','tuesday','wednesday','thursday','friday','saturday','sunday']),dayHours),maps_url:safeUrl.nullable(),cover_asset_id:z.uuid().nullable(),is_visible:z.boolean(),display_order:z.number().int().nonnegative().max(100000)}).strict();
export const profileListQuerySchema=z.object({search:z.string().trim().max(120).optional(),limit:z.coerce.number().int().min(1).max(100).default(50),offset:z.coerce.number().int().min(0).default(0)});
