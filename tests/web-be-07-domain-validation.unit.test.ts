import { describe, expect, it } from 'vitest';
import { defaultWebsiteHostname, HostnameValidationError, isRootWwwPair, normalizeHostname, reservedWebsiteSlugs, websiteSlugSchema } from '../src/modules/websites/website-domains.service.js';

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
    expect(defaultWebsiteHostname('alpha')).toBe('alpha.studentconnect.com');
    expect(websiteSlugSchema.safeParse('alpha').success).toBe(true);
    for(const slug of reservedWebsiteSlugs){expect(websiteSlugSchema.safeParse(slug.toUpperCase()).success).toBe(false);}
    expect(websiteSlugSchema.safeParse('alpha.studentconnect.com').success).toBe(false);
  });
});
