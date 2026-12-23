import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { processWebsiteImage } from '../src/modules/websites/website-assets.service.js';
import { websiteAssetMetadataSchema, websiteAssetTypeSchema } from '../src/modules/websites/website-assets.schema.js';

describe('WEB-BE-04 website media validation',()=>{
 it('decodes, rotates, re-encodes supported images and strips metadata',async()=>{
  const input=await sharp({create:{width:96,height:64,channels:3,background:'#446688'}}).jpeg().withExif({IFD0:{Copyright:'private-metadata'}}).toBuffer();
  const processed=await processWebsiteImage(input,'image/jpeg');
  const output=await sharp(processed.bytes).metadata();
  expect(processed.mimeType).toBe('image/jpeg');expect(processed.width).toBe(96);expect(processed.height).toBe(64);expect(output.exif).toBeUndefined();
 });
 it('rejects spoofed, corrupted, unsupported and excessive-dimension files',async()=>{
  const png=await sharp({create:{width:16,height:16,channels:4,background:'#ffffff'}}).png().toBuffer();
  await expect(processWebsiteImage(png,'image/jpeg')).rejects.toMatchObject({status:415,code:'FILE_CONTENT_TYPE_MISMATCH'});
  await expect(processWebsiteImage(Buffer.from('<html>not an image</html>'),'image/png')).rejects.toMatchObject({status:415,code:'INVALID_IMAGE_CONTENT'});
  await expect(processWebsiteImage(png,'image/svg+xml')).rejects.toMatchObject({status:415,code:'FILE_TYPE_NOT_ALLOWED'});
  const wide=await sharp({create:{width:8193,height:1,channels:3,background:'#ffffff'}}).png().toBuffer();
  await expect(processWebsiteImage(wide,'image/png')).rejects.toMatchObject({status:413,code:'IMAGE_DIMENSIONS_EXCEEDED'});
  await expect(processWebsiteImage(Buffer.alloc(10*1024*1024+1),'image/png')).rejects.toMatchObject({status:413,code:'FILE_SIZE_INVALID'});
 });
 it('accepts and re-encodes WebP without changing its format',async()=>{
  const input=await sharp({create:{width:24,height:18,channels:3,background:'#885522'}}).webp().toBuffer();
  const output=await processWebsiteImage(input,'image/webp');
  expect((await sharp(output.bytes).metadata()).format).toBe('webp');
 });
 it('validates asset classifications and safe metadata updates',()=>{
  expect(websiteAssetTypeSchema.safeParse('faculty_photo').success).toBe(true);
  expect(websiteAssetTypeSchema.safeParse('student_achievement').success).toBe(false);
  expect(websiteAssetMetadataSchema.safeParse({alt_text:'  Institute logo  '}).success).toBe(true);
  expect(websiteAssetMetadataSchema.safeParse({status:'available'}).success).toBe(false);
  expect(websiteAssetMetadataSchema.safeParse({alt_text:'x'.repeat(301)}).success).toBe(false);
 });
});
