import { describe, expect, it } from 'vitest';
import { buildDefaultWebsiteConfiguration, normalizeWebsiteConfiguration, websiteConfigurationSchema, websiteTestimonialSchema } from '../src/modules/websites/website-configuration.schema.js';

const institute={name:'Northside Academy',description:'Learning well',branding:{primary_color:'#123456'},email:'hello@example.test',phone:'+15555550100',address:'1 Main St',city:'Boston',state:'MA',postal_code:'02110',country_code:'US'};
const defaults=()=>buildDefaultWebsiteConfiguration(institute);

describe('WEB-BE-02 website configuration contract',()=>{
 it('builds valid modern defaults with required home and all homepage section types',()=>{
  const config=defaults();expect(websiteConfigurationSchema.safeParse(config).success).toBe(true);
  expect(config.pages.find((page)=>page.type==='home')?.sections).toHaveLength(10);
  expect(config.navigation.map((item)=>item.page)).toContain('home');
 });
 it('rejects unsupported colors and fonts',()=>{
  const config=defaults();expect(websiteConfigurationSchema.safeParse({...config,appearance:{...config.appearance,primary_color:'red'}}).success).toBe(false);
  expect(websiteConfigurationSchema.safeParse({...config,appearance:{...config.appearance,font:'remote-font'}}).success).toBe(false);
 });
 it('requires the home page and rejects duplicate section types',()=>{
  const config=defaults();const pages=config.pages.map((page)=>page.type==='home'?{...page,enabled:false}:page);
  expect(websiteConfigurationSchema.safeParse({...config,pages}).success).toBe(false);
  const home=config.pages.find((page)=>page.type==='home')!;
  expect(websiteConfigurationSchema.safeParse({...config,pages:config.pages.map((page)=>page.type==='home'?{...page,sections:[...page.sections,home.sections[0]!]}:page)}).success).toBe(false);
 });
 it('rejects visible navigation for disabled pages and unsafe URLs',()=>{
  const config=defaults();const pages=config.pages.map((page)=>page.type==='about'?{...page,enabled:false}:page);
  expect(websiteConfigurationSchema.safeParse({...config,pages}).success).toBe(false);
  expect(websiteConfigurationSchema.safeParse({...config,contact:{...config.contact,social_links:[{platform:'instagram',url:'javascript:alert(1)'}]}}).success).toBe(false);
 });
 it('upgrades WEB-BE-01 minimal drafts without losing institute identity or supported branding',()=>{
  const upgraded=normalizeWebsiteConfiguration({schema_version:1,template:'modern',name:'My Website',branding:{primary_color:'#abcdef'},contact:{email:'custom@example.test'}},institute);
  expect(upgraded.branding.display_name).toBe('My Website');expect(upgraded.appearance.primary_color).toBe('#abcdef');expect(upgraded.contact.email).toBe('custom@example.test');
 });
 it('supports website profile selections in the correct sections and rejects duplicate references',()=>{
  const config=defaults(),id='d6c88476-675c-4d70-90c3-3f2f8e71cdda';
  const pages=config.pages.map((page)=>page.type==='home'?{...page,sections:page.sections.map((section)=>section.type==='featured_courses'?{...section,course_ids:[id]}:section)}:page);
  expect(websiteConfigurationSchema.safeParse({...config,pages}).success).toBe(true);
  const duplicate=pages.map((page)=>page.type==='home'?{...page,sections:page.sections.map((section)=>section.type==='featured_courses'?{...section,course_ids:[id,id]}:section)}:page);
  expect(websiteConfigurationSchema.safeParse({...config,pages:duplicate}).success).toBe(false);
 });
 it('supports achievement selections, hand-entered statistics, marketing and privacy copy without unsafe markup',()=>{
  const config=defaults(),achievementId='d6c88476-675c-4d70-90c3-3f2f8e71cdda';
  const pages=config.pages.map((page)=>page.type==='home'?{...page,sections:page.sections.map((section)=>section.type==='achievements'?{...section,achievement_ids:[achievementId]}:section.type==='institute_highlights'?{...section,items:[{label:'Years teaching',value:'18',icon:'experience'}]}:section.type==='about'?{...section,vision:'Teach with care',mission:'Help learners grow',teaching_approach:'Practice every day',facilities:[{title:'Library',description:'Quiet study space'}]}:section)}:page);
  expect(websiteConfigurationSchema.safeParse({...config,pages,privacy:{policy_mode:'institute_managed',sections:[{heading:'Information use',body:'We use enquiry details to reply.'}]}}).success).toBe(true);
  expect(websiteConfigurationSchema.safeParse({...config,privacy:{policy_mode:'institute_managed',sections:[{heading:'Policy',body:'<script>alert(1)</script>'}]}}).success).toBe(false);
 });
 it('validates hidden-by-default testimonials, stable IDs, plain text and optional five-point ratings',()=>{
  const input={id:'d6c88476-675c-4d70-90c3-3f2f8e71cdda',author_name:'Learner',author_type:'student' as const,text:'Supportive teachers and clear lessons.',course_or_designation:null,rating:5,photo_asset_id:null,consent_confirmed_at:null,consent_confirmed_by:null,consent_withdrawn_at:null,consent_withdrawn_by:null,consent_withdrawal_reason:null};
  expect(websiteTestimonialSchema.parse(input).is_visible).toBe(false);
  expect(websiteTestimonialSchema.safeParse({...input,rating:6}).success).toBe(false);
  expect(websiteTestimonialSchema.safeParse({...input,text:'<img src=x onerror=alert(1)>'}).success).toBe(false);
  expect(websiteTestimonialSchema.safeParse({...input,author_type:'staff'}).success).toBe(false);
 });
});
