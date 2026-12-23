import { z } from 'zod';

const shortText = z.string().trim().min(1).max(180);
const description = z.string().trim().max(2000);
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const safeUrl = z.string().url().refine((value) => ['https:', 'http:'].includes(new URL(value).protocol), 'Only HTTP(S) URLs are supported');
const publicPhone=z.string().trim().regex(/^\+?[0-9][0-9 ()-]{5,39}$/);
const profileReferences = z.array(z.uuid()).max(20).superRefine((items,ctx)=>{if(new Set(items).size!==items.length)ctx.addIssue({code:'custom',message:'Profile references must be unique'});});
const layout = z.enum(['standard', 'split', 'centered', 'cards', 'minimal']);
const sectionBase = { enabled: z.boolean(), layout, heading: shortText.optional(), description: description.optional() };
const stat = z.object({ label: shortText, value: shortText, icon:z.enum(['experience','students','awards','faculty','branches','custom']).optional() }).strict();
const benefit = z.object({ title: shortText, description }).strict();
const plainMarketingText=z.string().trim().max(3000).refine((value)=>!/<\s*\/?\s*[a-z][^>]*>/i.test(value),'HTML markup is not supported');
const seoText=(max:number)=>z.string().trim().max(max).refine((value)=>!/<\s*\/?\s*[a-z][^>]*>/i.test(value),'HTML markup is not supported').transform((value)=>value||null).nullable().optional();
const pageSeoSchema=z.object({title:seoText(180),description:seoText(320),social_image_asset_id:z.uuid().nullable().optional()}).strict();
const websiteSeoSchema=z.object({
 mode:z.literal('deferred').optional(),
 indexing_enabled:z.boolean().default(true),
 default_title:seoText(180).default(null),
 default_description:seoText(320).default(null),
 social_image_asset_id:z.uuid().nullable().default(null),
 google_verification:z.string().trim().max(200).transform((value)=>value||null).refine((value)=>value===null||/^[A-Za-z0-9_-]{1,200}$/.test(value),'Invalid Google verification token').nullable().default(null),
 pages:z.object({home:pageSeoSchema.optional(),about:pageSeoSchema.optional(),courses:pageSeoSchema.optional(),faculty:pageSeoSchema.optional(),achievements:pageSeoSchema.optional(),contact:pageSeoSchema.optional()}).strict().default({}),
}).strict();
export const websiteTestimonialSchema=z.object({
 id:z.uuid(),author_name:shortText,author_type:z.enum(['student','parent']),text:z.string().trim().min(1).max(2000).refine((value)=>!/<\s*\/?\s*[a-z][^>]*>/i.test(value),'HTML markup is not supported'),
 course_or_designation:z.string().trim().max(160).nullable(),rating:z.number().int().min(1).max(5).nullable(),photo_asset_id:z.uuid().nullable(),
 is_visible:z.boolean().default(false),display_order:z.number().int().min(0).max(100000).default(0),
 consent_confirmed_at:z.iso.datetime({offset:true}).nullable(),consent_confirmed_by:z.uuid().nullable(),consent_withdrawn_at:z.iso.datetime({offset:true}).nullable(),consent_withdrawn_by:z.uuid().nullable(),consent_withdrawal_reason:z.string().trim().max(1000).nullable(),
}).strict();
export const websiteTestimonialsSchema=z.array(websiteTestimonialSchema).max(40).superRefine((items,ctx)=>{const ids=new Set<string>();items.forEach((item,index)=>{if(ids.has(item.id))ctx.addIssue({code:'custom',path:[index,'id'],message:'Testimonial identifiers must be unique'});ids.add(item.id);});});
const privacySection=z.object({heading:shortText,body:plainMarketingText.min(1)}).strict();
const sectionSchemas = [
  z.object({ type:z.literal('hero'),...sectionBase,image_asset_id:z.uuid().nullable(),cta_label:shortText.optional(),cta_action:z.enum(['contact','courses','enquiry']).optional() }).strict(),
  z.object({ type:z.literal('institute_highlights'),...sectionBase,items:z.array(stat).max(8) }).strict(),
  z.object({ type:z.literal('about'),...sectionBase,image_asset_id:z.uuid().nullable(),introduction:plainMarketingText.optional(),vision:plainMarketingText.optional(),mission:plainMarketingText.optional(),teaching_approach:plainMarketingText.optional(),facilities:z.array(benefit).max(12).optional() }).strict(),
  z.object({ type:z.literal('featured_courses'),...sectionBase,course_ids:profileReferences }).strict(),
  z.object({ type:z.literal('why_choose_us'),...sectionBase,items:z.array(benefit).max(12) }).strict(),
  z.object({ type:z.literal('faculty_showcase'),...sectionBase,faculty_ids:profileReferences }).strict(),
  z.object({ type:z.literal('achievements'),...sectionBase,achievement_ids:profileReferences }).strict(),
  z.object({ type:z.literal('testimonials'),...sectionBase,presentation:z.enum(['cards','quotes','carousel']) }).strict(),
  z.object({ type:z.literal('branches'),...sectionBase,branch_ids:profileReferences }).strict(),
  z.object({ type:z.literal('admission_enquiry'),...sectionBase,cta_label:shortText,presentation:z.enum(['button','compact','full']) }).strict(),
] as const;
export const websiteSectionSchema = z.discriminatedUnion('type', sectionSchemas);
export const websitePageSchema = z.object({ type:z.enum(['home','about','courses','course_details','faculty','achievements','contact']), enabled:z.boolean(), sections:z.array(websiteSectionSchema).max(10) }).strict().superRefine((page,ctx)=>{
  if(page.type==='home'&&!page.enabled) ctx.addIssue({code:'custom',path:['enabled'],message:'Home page is required'});
  const seen=new Set<string>(); for(const [i,section] of page.sections.entries()){ if(seen.has(section.type))ctx.addIssue({code:'custom',path:['sections',i,'type'],message:'Section type may appear only once per page'}); seen.add(section.type); if(!(supportedSectionsByPage[page.type] as readonly string[]).includes(section.type))ctx.addIssue({code:'custom',path:['sections',i,'type'],message:'Section is unsupported on this page'}); }
});
const navItem=z.object({page:z.enum(['home','about','courses','faculty','achievements','contact']),label:shortText,visible:z.boolean()}).strict();
export const websiteConfigurationSchema=z.object({
 schema_version:z.literal(2),template:z.literal('modern'),
 branding:z.object({display_name:shortText,logo_asset_id:z.uuid().nullable(),favicon_asset_id:z.uuid().nullable()}).strict(),
 appearance:z.object({primary_color:color,secondary_color:color,font:z.enum(['modern-sans','classic-serif','geometric-sans']),option:z.enum(['clean','warm','bold'])}).strict(),
 header:z.object({layout:z.enum(['standard','centered','compact']),show_branding:z.boolean(),show_enquiry_cta:z.boolean(),enquiry_cta_label:shortText,show_public_contact:z.boolean(),show_student_portal_link:z.boolean()}).strict(),
 navigation:z.array(navItem).max(6).superRefine((items,ctx)=>{const seen=new Set<string>();items.forEach((item,i)=>{if(seen.has(item.page))ctx.addIssue({code:'custom',path:[i,'page'],message:'Duplicate navigation page'});seen.add(item.page);});}),
 pages:z.array(websitePageSchema).length(7).superRefine((pages,ctx)=>{const seen=new Set<string>();pages.forEach((page,i)=>{if(seen.has(page.type))ctx.addIssue({code:'custom',path:[i,'type'],message:'Duplicate page type'});seen.add(page.type);});if(!seen.has('home'))ctx.addIssue({code:'custom',path:[],message:'Home page is required'});}),
 testimonials:websiteTestimonialsSchema,footer:z.object({layout:z.enum(['standard','columns','minimal']),institute_description:description,show_quick_links:z.boolean(),show_contact:z.boolean(),show_social_links:z.boolean(),copyright_text:shortText,privacy_link_enabled:z.boolean()}).strict(),
 contact:z.object({phone:publicPhone.nullable(),email:z.string().email().nullable(),address:z.string().trim().max(500).nullable(),city:z.string().trim().max(120).nullable(),state:z.string().trim().max(120).nullable(),postal_code:z.string().trim().max(30).nullable(),country_code:z.string().regex(/^[A-Z]{2}$/),whatsapp_number:publicPhone.nullable(),whatsapp_message:z.string().trim().max(500),social_links:z.array(z.object({platform:z.enum(['facebook','instagram','youtube','linkedin']),url:safeUrl}).strict()).max(8)}).strict(),
 lead_generation:z.object({enabled:z.boolean().default(true),success_message:z.string().trim().min(1).max(300).default('Thank you for your enquiry. Our team will contact you shortly.'),floating_whatsapp_enabled:z.boolean().default(true),mobile_call_enabled:z.boolean().default(true),email_enabled:z.boolean().default(true)}).strict(),privacy:z.object({policy_mode:z.literal('institute_managed'),sections:z.array(privacySection).max(20).default([])}).strict(),seo:websiteSeoSchema,
}).strict().superRefine((configuration,ctx)=>{
 const enabled=new Set(configuration.pages.filter((page)=>page.enabled).map((page)=>page.type));
 configuration.navigation.forEach((item,index)=>{if(item.visible&&!enabled.has(item.page))ctx.addIssue({code:'custom',path:['navigation',index,'visible'],message:'Disabled pages cannot appear in navigation'});});
});
export type WebsiteConfiguration=z.infer<typeof websiteConfigurationSchema>;

export const supportedSectionsByPage={home:['hero','institute_highlights','about','featured_courses','why_choose_us','faculty_showcase','achievements','testimonials','branches','admission_enquiry'],about:['about','institute_highlights','why_choose_us','faculty_showcase','testimonials','branches'],courses:['featured_courses','admission_enquiry'],course_details:['featured_courses','admission_enquiry'],faculty:['faculty_showcase'],achievements:['achievements','testimonials'],contact:['branches','admission_enquiry']} as const;
export const modernTemplate={id:'modern',display_name:'Modern',description:'A clean, responsive institute website foundation.',appearance:{fonts:['modern-sans','classic-serif','geometric-sans'],options:['clean','warm','bold'],default_primary_color:'#1f4b99',default_secondary_color:'#f0a23b'},pages:['home','about','courses','course_details','faculty','achievements','contact'],sections:supportedSectionsByPage,layouts:['standard','split','centered','cards','minimal'],header_layouts:['standard','centered','compact'],footer_layouts:['standard','columns','minimal'],default_configuration:{schema_version:2,template:'modern',pages:['home','about','courses','course_details','faculty','achievements','contact'],home_sections:supportedSectionsByPage.home,navigation:['home','about','courses','faculty','contact'],font:'modern-sans',appearance:'clean'}} as const;
const emptySection=(type:WebsiteConfiguration['pages'][number]['sections'][number]['type'])=>{
 const base={type,enabled:true,layout:'standard' as const,heading:undefined,description:undefined};
 switch(type){case'hero':return{...base,type,layout:'split' as const,image_asset_id:null,cta_label:'Contact us',cta_action:'contact' as const};case'institute_highlights':return{...base,type,items:[]};case'about':return{...base,type,image_asset_id:null};case'featured_courses':return{...base,type,course_ids:[]};case'why_choose_us':return{...base,type,items:[]};case'faculty_showcase':return{...base,type,faculty_ids:[]};case'achievements':return{...base,type,achievement_ids:[]};case'testimonials':return{...base,type,presentation:'cards' as const};case'branches':return{...base,type,branch_ids:[]};case'admission_enquiry':return{...base,type,cta_label:'Enquire now',presentation:'button' as const};}
};
export const buildDefaultWebsiteConfiguration=(institute:{name:string;description:string|null;branding:unknown;email:string|null;phone:string|null;address:string|null;city:string|null;state:string|null;postal_code:string|null;country_code:string})=>{
 const pages:WebsiteConfiguration['pages']=modernTemplate.pages.map((type)=>({type,enabled:true,sections:type==='home'?modernTemplate.sections.home.map((section)=>emptySection(section)):[]}));
 const branding=(institute.branding&&typeof institute.branding==='object'?institute.branding:{}) as Record<string,unknown>;
 const proposed={schema_version:2 as const,template:'modern' as const,branding:{display_name:institute.name,logo_asset_id:null,favicon_asset_id:null},appearance:{primary_color:typeof branding.primary_color==='string'&&/^#[0-9a-fA-F]{6}$/.test(branding.primary_color)?branding.primary_color:'#1f4b99',secondary_color:typeof branding.secondary_color==='string'&&/^#[0-9a-fA-F]{6}$/.test(branding.secondary_color)?branding.secondary_color:'#f0a23b',font:'modern-sans' as const,option:'clean' as const},header:{layout:'standard' as const,show_branding:true,show_enquiry_cta:true,enquiry_cta_label:'Enquire now',show_public_contact:false,show_student_portal_link:false},navigation:[{page:'home' as const,label:'Home',visible:true},{page:'about' as const,label:'About',visible:true},{page:'courses' as const,label:'Courses',visible:true},{page:'faculty' as const,label:'Faculty',visible:true},{page:'contact' as const,label:'Contact',visible:true}],pages,testimonials:[],footer:{layout:'standard' as const,institute_description:institute.description??'',show_quick_links:true,show_contact:true,show_social_links:false,copyright_text:`© ${new Date().getFullYear()} ${institute.name}`,privacy_link_enabled:true},contact:{phone:institute.phone,email:institute.email,address:institute.address,city:institute.city,state:institute.state,postal_code:institute.postal_code,country_code:institute.country_code,whatsapp_number:null,whatsapp_message:'Hello, I would like to know more.',social_links:[]},lead_generation:{enabled:true,success_message:'Thank you for your enquiry. Our team will contact you shortly.',floating_whatsapp_enabled:true,mobile_call_enabled:true,email_enabled:true},privacy:{policy_mode:'institute_managed' as const},seo:{indexing_enabled:true,default_title:null,default_description:null,social_image_asset_id:null,google_verification:null,pages:{}}};
 return websiteConfigurationSchema.parse(proposed);
};
export const normalizeWebsiteConfiguration=(value:unknown,institute:Parameters<typeof buildDefaultWebsiteConfiguration>[0]):WebsiteConfiguration=>{
 const parsed=websiteConfigurationSchema.safeParse(value);if(parsed.success)return parsed.data;
 const base=buildDefaultWebsiteConfiguration(institute);
 if(value&&typeof value==='object'){
  const old=value as Record<string,unknown>;const oldBranding=old.branding&&typeof old.branding==='object'?old.branding as Record<string,unknown>:{};
  const oldContact=old.contact&&typeof old.contact==='object'?old.contact as Record<string,unknown>:{};
  const validColor=(candidate:unknown,fallback:string)=>typeof candidate==='string'&&/^#[0-9a-fA-F]{6}$/.test(candidate)?candidate:fallback;
  const validEmail=(candidate:unknown,fallback:string|null)=>typeof candidate==='string'&&z.string().email().safeParse(candidate).success?candidate:fallback;
  const validPhone=(candidate:unknown,fallback:string|null)=>typeof candidate==='string'&&publicPhone.safeParse(candidate).success?candidate:fallback;
  const candidate={...base,branding:{...base.branding,display_name:typeof old.name==='string'?old.name:base.branding.display_name},appearance:{...base.appearance,primary_color:validColor(oldBranding.primary_color,base.appearance.primary_color),secondary_color:validColor(oldBranding.secondary_color,base.appearance.secondary_color)},contact:{...base.contact,phone:validPhone(oldContact.phone,base.contact.phone),email:validEmail(oldContact.email,base.contact.email),address:typeof oldContact.address==='string'&&oldContact.address.length<=500?oldContact.address:base.contact.address}};
  return websiteConfigurationSchema.parse(candidate);
 }
 return base;
};
