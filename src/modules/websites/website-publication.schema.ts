import { z } from 'zod';
import { websiteConfigurationSchema } from './website-configuration.schema.js';

const safeText=z.string().max(5000).refine((value)=>!/<\s*\/?\s*[a-z][^>]*>/i.test(value),'HTML markup is not supported');
const assetReference=z.object({id:z.uuid(),usage:z.enum(['logo','favicon','hero','section_image','course_cover','faculty_photo','branch_cover','social_share','marketing']),asset_type:z.string(),alt_text:z.string().max(300).refine((value)=>!/<\s*\/?\s*[a-z][^>]*>/i.test(value),'HTML markup is not supported')}).strict();
const courseContent=z.object({id:z.uuid(),slug:z.string(),name:safeText,duration_value:z.number().nullable(),duration_unit:z.string().nullable(),short_description:safeText,description:safeText,eligibility:safeText,highlights:z.array(z.unknown()),price_display_mode:z.enum(['hidden','starting_from','fixed']),display_price:z.number().nullable(),seo:z.record(z.string(),z.unknown()),available_branch_ids:z.array(z.uuid()),cover_asset_id:z.uuid().nullable(),display_order:z.number().int().nonnegative().optional()}).strict();
const facultyContent=z.object({id:z.uuid(),display_name:safeText,designation:safeText,qualification:safeText,experience_years:z.number().nullable(),specializations:z.array(z.string()),biography:safeText,photo_asset_id:z.uuid().nullable(),display_order:z.number().int().nonnegative()}).strict();
const branchContent=z.object({id:z.uuid(),code:z.string(),name:safeText,address:safeText,city:safeText,state:safeText,postal_code:safeText,description:safeText,public_phone:z.string().nullable(),public_email:z.string().nullable(),whatsapp_number:z.string().nullable(),opening_hours:z.record(z.string(),z.unknown()),maps_url:z.string().nullable(),cover_asset_id:z.uuid().nullable(),display_order:z.number().int().nonnegative()}).strict();
const achievementContent=z.object({id:z.uuid(),source_type:z.enum(['internal','external']),category:z.string(),title:safeText,achievement_source:safeText.nullable(),description:safeText.nullable(),year:z.number().int().nullable(),marketing_description:safeText.nullable()}).strict();
const testimonialContent=z.object({id:z.uuid(),author_name:z.string().max(180),author_type:z.enum(['student','parent']),text:z.string().max(2000),course_or_designation:z.string().max(160).nullable(),rating:z.number().int().min(1).max(5).nullable(),photo_asset_id:z.null(),is_visible:z.literal(true),display_order:z.number().int().nonnegative()}).strict();
const publishedTestimonial=z.object({id:z.uuid(),author_name:z.string().max(180),author_type:z.enum(['student','parent']),text:z.string().max(2000),course_or_designation:z.string().max(160).nullable(),rating:z.number().int().min(1).max(5).nullable(),photo_asset_id:z.null(),is_visible:z.boolean(),display_order:z.number().int().nonnegative()}).strict();

export const websiteSnapshotSchema=z.object(websiteConfigurationSchema.shape).omit({testimonials:true}).extend({
  testimonials:z.array(publishedTestimonial).max(40),
  snapshot_schema_version:z.literal(1),
  draft_revision:z.number().int().positive(),
  website_identity:z.object({id:z.uuid(),slug:z.string(),display_name:z.string().max(180)}).strict(),
  effective_navigation:z.array(z.object({page:z.enum(['home','about','courses','faculty','achievements','contact']),label:z.string().max(180),visible:z.literal(true)}).strict()),
  content:z.object({courses:z.array(courseContent),faculty:z.array(facultyContent),branches:z.array(branchContent),achievements:z.array(achievementContent),testimonials:z.array(testimonialContent)}).strict(),
  asset_references:z.array(assetReference),
}).strict();

export const websiteRevocationSchema=z.object({
  target_type:z.enum(['course_profile','faculty_profile','branch_profile','achievement','testimonial','asset']),
  target_id:z.uuid(),
  reason:z.string().trim().min(1).max(1000),
}).strict();

export type WebsiteSnapshot=z.infer<typeof websiteSnapshotSchema>;
export type WebsitePublicationMessage={code:string;path:string;message:string};
