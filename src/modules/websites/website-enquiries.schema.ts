import { z } from 'zod';

const hasControlChars=(value:string)=>[...value].some((character)=>{const code=character.charCodeAt(0);return code<32||code===127;});
const cleanText=(max:number)=>z.string().trim().max(max).refine((value)=>!hasControlChars(value),'Control characters are not supported');
const email=z.string().trim().toLowerCase().email().max(320).optional();
const phone=z.string().trim().max(40).refine((value)=>/^[+\d\s().-]+$/.test(value)&&value.replace(/\D/g,'').length>=7&&value.replace(/\D/g,'').length<=15,'Invalid mobile number');
const attributionText=(max:number)=>z.string().trim().max(max).refine((value)=>!hasControlChars(value),'Control characters are not supported').transform((value)=>value||null).optional();

export const websitePublicEnquirySchema=z.object({
  student_name:cleanText(200).min(1),
  phone,
  email,
  course_slug:z.string().trim().min(3).max(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).optional(),
  branch_ref:z.string().trim().min(2).max(40).regex(/^[A-Za-z0-9-]+$/).optional(),
  message:cleanText(4000).optional(),
  consent:z.object({contact_allowed:z.literal(true),privacy_acknowledged:z.literal(true)}).strict(),
  attribution:z.object({
    hostname:z.string().trim().max(300).optional(),
    landing_path:z.string().trim().max(1000).optional(),
    referrer:z.string().trim().max(2000).optional(),
    utm_source:attributionText(200),utm_medium:attributionText(200),utm_campaign:attributionText(200),utm_content:attributionText(200),utm_term:attributionText(200),
  }).strict().optional(),
  idempotency_key:z.string().trim().min(8).max(160).optional(),
  honeypot:z.string().max(200).optional(),
}).strict();

export type WebsitePublicEnquiryInput=z.infer<typeof websitePublicEnquirySchema>;
