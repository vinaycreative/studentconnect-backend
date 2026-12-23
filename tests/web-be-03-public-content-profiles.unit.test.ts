import { describe, expect, it } from 'vitest';
import { websiteBranchProfileSchema, websiteCourseProfileSchema, websiteFacultyProfileSchema } from '../src/modules/websites/website-profiles.schema.js';

const course={short_description:'Short',description:'Long',eligibility:'Open',highlights:[],cover_asset_id:null,price_display_mode:'hidden' as const,display_price:null,seo:{},is_visible:false,display_order:0};
const faculty={display_name:'Public Name',designation:'Professor',qualification:'MSc',experience_years:4,specializations:['Math'],biography:'',photo_asset_id:null,is_visible:false,display_order:0};
const branch={description:'',public_phone:null,public_email:null,whatsapp_number:null,opening_hours:{monday:{closed:false,open:'09:00',close:'17:00'}},maps_url:null,cover_asset_id:null,is_visible:false,display_order:0};

describe('WEB-BE-03 website content profile validation',()=>{
 it('keeps operational prices separate and enforces marketing price modes',()=>{
  expect(websiteCourseProfileSchema.safeParse(course).success).toBe(true);
  expect(websiteCourseProfileSchema.safeParse({...course,price_display_mode:'fixed',display_price:null}).success).toBe(false);
  expect(websiteCourseProfileSchema.safeParse({...course,price_display_mode:'hidden',display_price:100}).success).toBe(false);
  expect(websiteCourseProfileSchema.safeParse({...course,slug:'courses'}).success).toBe(false);
 });
 it('accepts safe faculty profile data and rejects unsupported photos and negative experience',()=>{
  expect(websiteFacultyProfileSchema.safeParse(faculty).success).toBe(true);
  expect(websiteFacultyProfileSchema.safeParse({...faculty,photo_asset_id:'4c6a8b2e-5322-44f8-bb11-77dd4176bb23'}).success).toBe(false);
  expect(websiteFacultyProfileSchema.safeParse({...faculty,experience_years:-1}).success).toBe(false);
 });
 it('validates branch hours and safe map links',()=>{
  expect(websiteBranchProfileSchema.safeParse(branch).success).toBe(true);
  expect(websiteBranchProfileSchema.safeParse({...branch,opening_hours:{monday:{closed:false,open:'17:00',close:'09:00'}}}).success).toBe(false);
  expect(websiteBranchProfileSchema.safeParse({...branch,maps_url:'javascript:alert(1)'}).success).toBe(false);
 });
});
