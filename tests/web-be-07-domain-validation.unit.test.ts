import { describe, expect, it } from 'vitest';
import { env } from '../src/config/env.js';
import { defaultWebsiteDomainSuffix, defaultWebsiteHostname, defaultWebsiteUrl, HostnameValidationError, isRootWwwPair, normalizeHostname, reservedWebsiteSlugs, websiteSlugSchema } from '../src/modules/websites/website-domains.service.js';

describe('WEB-BE-07 hostname validation',()=>{
  it('normalizes case, trailing dots and IDNs to ASCII',()=>{
    expect(normalizeHostname('WWW.Example.co.uk.')).toMatchObject({hostname:'www.example.co.uk',registrableDomain:'example.co.uk',isWww:true});
    expect(normalizeHostname('bücher.example').hostname).toBe('xn--bcher-kva.example');
  });
  it('accepts root, www and individual subdomains with public suffix awareness',()=>{
    expect(normalizeHostname('example.co.uk').isRoot).toBe(true);
    expect(normalizeHostname('classes.example.co.uk').hostname).toBe('classes.example.co.uk');
    expect(isRootWwwPair('example.co.uk','www.example.co.uk')).toBe(true);
    expect(isRootWwwPair('classes.example.co.uk','www.example.co.uk')).toBe(false);
  });
  it.each(['https://example.com','example.com/path','a..example.com','*.example.com','localhost','127.0.0.1','example.com:443','user@example.com','-bad.example.com'])('rejects malformed or non-public hostname %s', (hostname)=>{
    expect(()=>normalizeHostname(hostname)).toThrow(HostnameValidationError);
  });
  it('uses DNS label boundary matching for reserved namespaces',()=>{
    expect(()=>normalizeHostname('campus.studentconnect.com')).toThrow(/Reserved/);
    expect(()=>normalizeHostname('API.StudentConnect.com.')).toThrow(/Reserved/);
    expect(normalizeHostname('studentconnect-example.com').hostname).toBe('studentconnect-example.com');
  });
  it('uses the single-level default hostname and reserves platform slugs independent of case',()=>{
    expect(defaultWebsiteHostname('alpha')).toBe(`alpha.${process.env.WEBSITE_BASE_DOMAIN ?? 'studentconnect.com'}`);
    expect(defaultWebsiteDomainSuffix()).toBe(`${process.env.WEBSITE_BASE_DOMAIN ?? 'studentconnect.com'}${process.env.WEBSITE_BASE_DOMAIN === 'localhost' && process.env.WEBSITE_PORT ? `:${process.env.WEBSITE_PORT}` : ''}`);
    expect(defaultWebsiteUrl(defaultWebsiteHostname('alpha'))).toBe(`${process.env.WEBSITE_PROTOCOL === 'http' ? 'http' : 'https'}://${defaultWebsiteHostname('alpha')}${process.env.WEBSITE_PORT ? `:${process.env.WEBSITE_PORT}` : ''}`);
    expect(websiteSlugSchema.safeParse('alpha').success).toBe(true);
    for(const slug of reservedWebsiteSlugs){expect(websiteSlugSchema.safeParse(slug.toUpperCase()).success).toBe(false);}
    expect(websiteSlugSchema.safeParse('alpha.studentconnect.com').success).toBe(false);
  });
  it('accepts only a valid one-label localhost tenant host in local development',()=>{
    const mutableEnv=env as typeof env & {WEBSITE_BASE_DOMAIN:string};
    const previous=mutableEnv.WEBSITE_BASE_DOMAIN;
    mutableEnv.WEBSITE_BASE_DOMAIN='localhost';
    try {
      expect(normalizeHostname('bright.localhost',{allowReserved:true,allowLocalDevelopmentHost:true}).hostname).toBe('bright.localhost');
      for(const hostname of ['localhost','nested.bright.localhost','bad_slug.localhost','api.localhost']){
        expect(()=>normalizeHostname(hostname,{allowLocalDevelopmentHost:true})).toThrow(HostnameValidationError);
      }
    } finally { mutableEnv.WEBSITE_BASE_DOMAIN=previous; }
  });
});
