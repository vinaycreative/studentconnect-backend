# Website Domain

**Version:** 1.0
**Status:** Approved business requirements
**Database:** [Communication & Website](../database/06-communication-website.md)

## Purpose

Provide independently branded institute websites through a shared application, including content management, templates, custom domains, SEO and public enquiry generation.

## 1. Website Model

- Each institute has one logical website.
- A website may showcase multiple branches.
- All institute websites use the same shared frontend application.
- Separate application deployments are not required for individual institutes.
- Each website maintains independent branding, content, domains and SEO configuration.
- Website availability is subject to subscription entitlements and applicable customer lifecycle policies.

## 2. Website Templates and Branding

- Institutes may select from supported application-managed templates.
- Templates define supported layouts, sections and presentation options.
- Website branding inherits institute branding by default.
- Support website-specific branding overrides.
- Allow configurable colors, logos, images, typography and supported presentation settings.
- Avoid duplicating complete institute branding information.
- Template changes must preserve compatible website content.

An unrestricted drag-and-drop website builder and dynamic template marketplace are outside the initial scope.

## 3. Content Management

Authorized institute members manage website content through the CRM.

Support:

- Homepage.
- About Us.
- Courses and programs.
- Faculty profiles.
- Branch information.
- Results and testimonials.
- Image galleries.
- Frequently asked questions.
- Contact information.
- Privacy policy and legal pages.
- Custom pages.
- Navigation and footer configuration.

Content uses supported configurable sections rather than independent management systems for every website component.

## 4. Draft and Publication Lifecycle

- Website configuration, pages and blog content support independent draft and published states.
- Editing a draft must not modify the live website.
- Authorized staff may preview unpublished content.
- Publication requires content validation and appropriate authorization.
- Publish approved content and associated public metadata together.
- Support unpublishing content.
- Preserve the currently published version while new changes remain in draft.
- Unpublished content must not appear through public endpoints or search engine discovery.

Full revision history and rollback are extended features.

## 5. Public Academic Information

Reuse existing institute, course, professor and branch information without creating duplicate operational entities.

Public content may include:

- Approved institute descriptions and contact details.
- Course names, descriptions and duration.
- Optional course pricing.
- Approved professor qualifications, biographies and photographs.
- Branch addresses and public contact information.

Internal business records must not be exposed directly.

Public academic information is represented through sanitized publication snapshots containing explicitly approved fields.

Internal changes do not automatically update published snapshots until republication.

Support prompt withdrawal of outdated or privacy-sensitive published information.

## 6. Public Data Privacy

The following information remains private by default:

- Student personal records.
- Guardian information.
- Student fee and payment records.
- Attendance records.
- Individual examination results.
- Employee employment information.
- Private professor contact details.
- Internal institute notes and operational records.

Student achievements, photographs and testimonials may be published only through explicitly authorized content workflows with applicable consent.

Public website access must not grant access to underlying private business records.

## 7. Domain Management

- Each website receives a default StudentConnect-hosted address.
- Support independently owned custom domains.
- A website may have multiple associated hostnames.
- Each hostname must belong to only one website.
- Each active website has one primary canonical domain.
- Custom domain ownership must be verified before activation.
- Secure HTTPS access is required.
- Secondary domains may redirect to the primary domain.
- Support domain removal and primary domain changes.

Website resolution must use trusted hostname mappings rather than caller-supplied institute identifiers.

Domain provisioning and certificate management follow the selected infrastructure provider.

## 8. Website Pages and Routing

- Each page maintains an identifiable URL within its website.
- Prevent conflicting public routes.
- Support independent course and branch pages.
- Support individual blog article URLs.
- Published titles, URLs and metadata must remain unchanged during draft editing.

Recommended route conventions:

- General pages: `/about`
- Course pages: `/courses/<slug>`
- Branch pages: `/branches/<slug>`
- Blog articles: `/blog/<slug>`

Public routes must resolve only content belonging to the applicable website.

## 9. Blog Management

- Support creating, editing and publishing blog articles.
- Maintain article titles, excerpts, cover images and content.
- Support author attribution.
- Support categories and tags.
- Support draft and scheduled publication.
- Maintain article-specific SEO metadata.
- Preserve published content independently of draft changes.

Advanced editorial workflows and taxonomy management are extended features.

## 10. Search Engine Optimization

Each institute website maintains independent SEO configuration.

Support:

- Website-wide SEO defaults.
- Page-specific meta titles and descriptions.
- Open Graph metadata.
- Canonical URLs.
- XML sitemaps.
- Robots configuration.
- Applicable structured data.
- Indexable public course, branch and blog pages.
- Mobile-friendly presentation.

Canonical URLs must use the active primary domain.

Sitemaps must include only eligible published routes.

Draft previews and private content must not be publicly indexable.

SEO metadata and cached content must remain isolated between institute websites.

## 11. Public Enquiry Integration

- Public visitors may submit enquiries without authentication.
- Capture student contact information, course interests, preferred branch and applicable messages.
- Website enquiries enter the existing student enquiry workflow.
- Preserve the website as the enquiry source.
- Validate submitted course and branch references against the applicable institute and public offerings.
- Apply spam protection, rate limiting and input validation.
- New enquiries become available to authorized CRM members.

Submitting an enquiry must not automatically create a student profile, enrollment or authentication account.

Website enquiries must not use an independent lead management system.

## 12. Website Media

- Reuse centralized file management for images, documents and other supported assets.
- Validate file ownership and public-access eligibility.
- Explicitly approve assets before public publication.
- Preserve private file access restrictions.
- Remove withdrawn assets from public availability where applicable.

Private student documents must never become public through website configuration.

## 13. Business Invariants

- One logical website per institute.
- All websites share the same application infrastructure.
- Website content and domain mappings must remain tenant-isolated.
- Custom domains require ownership verification.
- Each active website has one primary canonical domain.
- Draft changes must not modify published content.
- Public information requires explicit publication.
- Website routes, caches and SEO metadata must remain tenant-aware.
- Public enquiries reuse the student lifecycle domain.
- Subscription expiry must not automatically delete website content.
- Cross-tenant website relationships are prohibited.

## 14. Dependencies

- Foundation: institutes, branches, branding, professors and permissions.
- Academic structure: courses and branch availability.
- Student lifecycle: public enquiry management.
- Platform: website entitlements, domain limits and subscription status.
- Shared infrastructure: files, scheduled publication, auditing and background events.

## 15. Pending Decisions

- Default website URL format.
- Domain provisioning and SSL infrastructure.
- Initial template catalog and supported sections.
- Public content consent and withdrawal policies.
- URL changes and redirect management.
- Cache invalidation and publication synchronization.
- Website availability during subscription expiry.
- Public enquiry spam protection mechanisms.
- Website analytics and traffic reporting.

Resolve applicable pending decisions before implementing affected operations. Do not introduce additional website infrastructure or CMS capabilities without explicit approval.
