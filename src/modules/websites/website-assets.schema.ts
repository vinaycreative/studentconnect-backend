import { z } from 'zod';

export const WEBSITE_ASSET_TYPES=['logo','favicon','hero','section_image','course_cover','faculty_photo','branch_cover','social_share','marketing'] as const;
export const websiteAssetTypeSchema=z.enum(WEBSITE_ASSET_TYPES);
export const websiteAssetMetadataSchema=z.object({asset_type:websiteAssetTypeSchema.optional(),alt_text:z.string().trim().max(300).optional()}).strict().refine((value)=>value.asset_type!==undefined||value.alt_text!==undefined,'At least one metadata field is required');
export const websiteAssetListQuerySchema=z.object({asset_type:websiteAssetTypeSchema.optional(),status:z.enum(['available','revoked']).optional(),limit:z.coerce.number().int().min(1).max(100).default(50),offset:z.coerce.number().int().min(0).default(0)}).strict();
export const websiteAssetDeleteQuerySchema=z.object({mode:z.enum(['remove','revoke']).default('remove')}).strict();
export const websiteAssetUploadMetadataSchema=z.object({asset_type:websiteAssetTypeSchema,alt_text:z.string().trim().max(300).default('')}).strict();

export type WebsiteAssetType=typeof WEBSITE_ASSET_TYPES[number];
