import { describe, expect, it } from 'vitest';
import { buildDefaultWebsiteConfiguration, websiteConfigurationSchema } from '../src/modules/websites/website-configuration.schema.js';
import { websiteCourseProfileSchema } from '../src/modules/websites/website-profiles.schema.js';
import { buildPublicWebsiteSitemap, resolvePublicCourseSeo, resolvePublicPageSeo, type PublicWebsiteContext } from '../src/modules/websites/public-website.service.js';

const institute={name:'SEO Academy',description:'Published institute description',branding:{},email:'hello@example.test',phone:'+15555550100',address:'1 Main St',city:'Boston',state:'MA',postal_code:'02110',country_code:'US'};
const course={short_description:'Course summary',description:'Course details',eligibility:'Open',highlights:[],cover_asset_id:null,price_display_mode:'hidden' as const,display_price:null,seo:{},is_visible:false,display_order:0};
const assetId='d6c88476-675c-4d70-90c3-3f2f8e71cdda';
const seoContext=(primaryHostname:string,indexingEnabled=true)=>{
 const configuration=buildDefaultWebsiteConfiguration(institute);
 const course={id:'249c4bc4-b889-40bb-a9ef-d8274a962d39',slug:'jee-foundation',name:'JEE Foundation',duration_value:12,duration_unit:'weeks',short_description:'Published course summary',description:'Published details',eligibility:'Open',highlights:[],price_display_mode:'hidden' as const,display_price:null,seo:{},available_branch_ids:[],cover_asset_id:null,display_order:0};
 const snapshot={...configuration,seo:{...configuration.seo,indexing_enabled:indexingEnabled},snapshot_schema_version:1 as const,draft_revision:4,website_identity:{id:'cc2f64d0-2016-4576-8db6-a868fd596889',slug:'seo-academy',display_name:'SEO Academy'},effective_navigation:configuration.navigation.filter((item)=>item.visible).map((item)=>({...item,visible:true as const})),content:{courses:[course],faculty:[],branches:[],achievements:[],testimonials:[]},asset_references:[]};
 return{websiteId:snapshot.website_identity.id,instituteId:'b196a34d-e205-44bb-a22d-0f6d26eb3701',slug:snapshot.website_identity.slug,publishedRevision:4,snapshot,eligible:{courses:new Set([course.id]),faculty:new Set<string>(),branches:new Set<string>(),achievements:new Set<string>(),testimonials:new Set<string>(),assets:new Set<string>()},primaryHostname} as unknown as PublicWebsiteContext;
};

describe('WEB-BE-10 SEO configuration',()=>{
 it('defaults new SEO settings to indexing enabled and upgrades the existing deferred configuration shape',()=>{
  const defaults=buildDefaultWebsiteConfiguration(institute);
  expect(defaults.seo.indexing_enabled).toBe(true);
  const legacy=websiteConfigurationSchema.parse({...defaults,seo:{mode:'deferred'}});
  expect(legacy.seo.indexing_enabled).toBe(true);
  expect(legacy.seo.pages).toEqual({});
 });
 it('accepts bounded plain global and fixed-page metadata and normalizes blank overrides',()=>{
  const defaults=buildDefaultWebsiteConfiguration(institute);
  const parsed=websiteConfigurationSchema.parse({...defaults,seo:{...defaults.seo,default_title:' Academy SEO ',default_description:'A safe description',social_image_asset_id:assetId,google_verification:'abc-123_token',pages:{about:{title:'',description:'About details',social_image_asset_id:assetId}}}});
  expect(parsed.seo.default_title).toBe('Academy SEO');
  expect(parsed.seo.pages.about?.title).toBeNull();
  expect(websiteConfigurationSchema.parse({...defaults,seo:{...defaults.seo,google_verification:' '}}).seo.google_verification).toBeNull();
  expect(websiteConfigurationSchema.safeParse({...defaults,seo:{...defaults.seo,pages:{course_details:{title:'Unsupported'}}}}).success).toBe(false);
 });
 it('rejects markup, oversized values, arbitrary verification markup and invalid social asset IDs',()=>{
  const defaults=buildDefaultWebsiteConfiguration(institute);
  expect(websiteConfigurationSchema.safeParse({...defaults,seo:{...defaults.seo,default_title:'<script>alert(1)</script>'}}).success).toBe(false);
  expect(websiteConfigurationSchema.safeParse({...defaults,seo:{...defaults.seo,default_description:'x'.repeat(321)}}).success).toBe(false);
  expect(websiteConfigurationSchema.safeParse({...defaults,seo:{...defaults.seo,google_verification:'<meta name="google-site-verification">'}}).success).toBe(false);
  expect(websiteConfigurationSchema.safeParse({...defaults,seo:{...defaults.seo,social_image_asset_id:'not-a-uuid'}}).success).toBe(false);
 });
 it('supports safe course SEO overrides and rejects markup and unsupported keys',()=>{
  expect(websiteCourseProfileSchema.safeParse({...course,seo:{title:'Course title',description:'Course description',social_image_asset_id:assetId}}).success).toBe(true);
  expect(websiteCourseProfileSchema.safeParse({...course,seo:{title:'<b>Course</b>'}}).success).toBe(false);
  expect(websiteCourseProfileSchema.safeParse({...course,seo:{canonical_url:'https://external.example'}}).success).toBe(false);
 });
 it('uses the trusted effective primary hostname for canonical and sitemap URLs and suppresses all inventory when noindex is set',()=>{
  const context=seoContext('www.alphaacademy.in');
  expect(resolvePublicPageSeo(context,'about').canonical_url).toBe('https://www.alphaacademy.in/about');
  expect(resolvePublicCourseSeo(context,context.snapshot.content.courses[0]!).canonical_url).toBe('https://www.alphaacademy.in/courses/jee-foundation');
  const sitemap=buildPublicWebsiteSitemap(context);expect(sitemap.urls[0]?.loc).toBe('https://www.alphaacademy.in/');expect(sitemap.urls.at(-1)?.loc).toBe('https://www.alphaacademy.in/courses/jee-foundation');
  expect(buildPublicWebsiteSitemap(seoContext('alphaacademy.in',false)).urls).toEqual([]);
 });
});
