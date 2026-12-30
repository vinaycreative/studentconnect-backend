import { afterEach, describe, expect, it, vi } from 'vitest';
import * as dbModule from '../src/config/db.js';
import {
  deriveEffectiveWebsiteAvailability,
  loadPublicWebsiteContext,
  WEBSITE_TEMP_UNAVAILABLE_MESSAGE,
  websiteTemporarilyUnavailable,
} from '../src/modules/websites/public-website.service.js';
import { websiteSnapshotSchema } from '../src/modules/websites/website-publication.schema.js';
import { subscriptionsService } from '../src/modules/platform/subscriptions/index.js';
import type { InstituteEntitlementSnapshot } from '../src/modules/platform/subscriptions/subscriptions.types.js';

const INST_ID = '01950000-0000-7000-8000-000000000010';
const WEBSITE_ID = '01950000-0000-7000-8000-000000000100';

const makeSnapshot = (
  overrides: Partial<InstituteEntitlementSnapshot>,
): Pick<
  InstituteEntitlementSnapshot,
  'business_operations_enabled' | 'subscription_status' | 'access_mode' | 'entitlements'
> => ({
  business_operations_enabled: true,
  subscription_status: 'active',
  access_mode: 'full',
  entitlements: [
    {
      feature_key: 'website.enabled',
      is_enabled: true,
      limit_value: null,
      unlimited: false,
      value_type: 'boolean',
      source: 'plan_default',
    } as never,
  ],
  ...overrides,
});

const minimalPublishedSnapshot = {
  snapshot_schema_version: 1,
  template: { key: 'modern', version: 1 },
  branding: { display_name: 'Acme Academy', logo_asset_id: null, favicon_asset_id: null },
  appearance: { primary_color: '#111111', secondary_color: '#222222', accent_color: '#333333', font_family: 'inter' },
  header: { show_logo: true, show_cta: false, cta_label: null, cta_action: null },
  navigation: [],
  effective_navigation: [],
  footer: { institute_description: null, show_social_links: false, copyright_text: null },
  contact: { email: null, phone: null, whatsapp: null, address: null, social_links: {} },
  lead_generation: { enabled: false },
  privacy: { sections: [] },
  seo: { default_title: null, default_description: null, social_image_asset_id: null, indexing_enabled: true, google_verification: null, pages: {} },
  pages: [],
  content: { courses: [], faculty: [], branches: [], achievements: [], testimonials: [] },
  asset_references: [],
};

describe('SUB-BE-14 Institute Website subscription access control (unit)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('derives effective website availability accurately without mutating stored publication status', () => {
    // Active + published + entitled -> available
    expect(
      deriveEffectiveWebsiteAvailability(
        { status: 'published', published_config: { snapshot_schema_version: 1 } },
        'active',
        makeSnapshot({ access_mode: 'full', business_operations_enabled: true }),
      ),
    ).toEqual({
      available: true,
      reason: null,
      publication_status: 'published',
      effective_availability: 'available',
      restriction_reason: null,
    });

    // Expired (read_only) + published -> suspended (stored publication_status stays 'published')
    expect(
      deriveEffectiveWebsiteAvailability(
        { status: 'published', published_config: { snapshot_schema_version: 1 } },
        'active',
        makeSnapshot({
          subscription_status: 'expired',
          access_mode: 'read_only',
          business_operations_enabled: false,
          entitlements: [],
        }),
      ),
    ).toEqual({
      available: false,
      reason: 'subscription_unavailable',
      publication_status: 'published',
      effective_availability: 'suspended',
      restriction_reason: 'SUBSCRIPTION_EXPIRED',
    });

    // Unsubscribed (denied) + published -> unavailable
    expect(
      deriveEffectiveWebsiteAvailability(
        { status: 'published', published_config: { snapshot_schema_version: 1 } },
        'active',
        makeSnapshot({
          subscription_status: 'unsubscribed',
          access_mode: 'denied',
          business_operations_enabled: false,
          entitlements: [],
        }),
      ),
    ).toEqual({
      available: false,
      reason: 'subscription_unavailable',
      publication_status: 'published',
      effective_availability: 'unavailable',
      restriction_reason: 'SUBSCRIPTION_REQUIRED',
    });

    // Active + website.enabled disabled -> unavailable
    expect(
      deriveEffectiveWebsiteAvailability(
        { status: 'published', published_config: { snapshot_schema_version: 1 } },
        'active',
        makeSnapshot({ entitlements: [] }),
      ),
    ).toEqual({
      available: false,
      reason: 'website_entitlement_disabled',
      publication_status: 'published',
      effective_availability: 'unavailable',
      restriction_reason: 'WEBSITE_ENTITLEMENT_DISABLED',
    });

    // Inactive institute -> unavailable
    expect(
      deriveEffectiveWebsiteAvailability(
        { status: 'published', published_config: { snapshot_schema_version: 1 } },
        'suspended',
        makeSnapshot({ access_mode: 'full', business_operations_enabled: true }),
      ),
    ).toEqual({
      available: false,
      reason: 'institute_unavailable',
      publication_status: 'published',
      effective_availability: 'unavailable',
      restriction_reason: 'INSTITUTE_UNAVAILABLE',
    });

    // Draft-only -> unpublished
    expect(
      deriveEffectiveWebsiteAvailability(
        { status: 'draft' },
        'active',
        makeSnapshot({ access_mode: 'full', business_operations_enabled: true }),
      ),
    ).toEqual({
      available: false,
      reason: 'not_published',
      publication_status: 'draft',
      effective_availability: 'unpublished',
      restriction_reason: 'WEBSITE_NOT_PUBLISHED',
    });

    // Manually unpublished -> unpublished
    expect(
      deriveEffectiveWebsiteAvailability(
        { status: 'unpublished' },
        'active',
        makeSnapshot({ access_mode: 'full', business_operations_enabled: true }),
      ),
    ).toEqual({
      available: false,
      reason: 'manually_unpublished',
      publication_status: 'unpublished',
      effective_availability: 'unpublished',
      restriction_reason: 'WEBSITE_UNPUBLISHED',
    });
  });

  it('produces a neutral HTTP 503 suspension error without leaking commercial details', () => {
    const err = websiteTemporarilyUnavailable();
    expect(err.status).toBe(503);
    expect(err.code).toBe('WEBSITE_TEMPORARILY_UNAVAILABLE');
    expect(err.message).toBe(WEBSITE_TEMP_UNAVAILABLE_MESSAGE);
    expect(err.message.toLowerCase()).not.toMatch(/subscription|price|billing|invoice|renew|quota|plan|₹|\$/);
  });

  it('throws 503 WEBSITE_TEMPORARILY_UNAVAILABLE in loadPublicWebsiteContext when published site subscription expired', async () => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      maybeSingle: async () => ({
        data: {
          id: WEBSITE_ID,
          institute_id: INST_ID,
          slug: 'acme-academy',
          status: 'published',
          published_config: minimalPublishedSnapshot,
          published_revision: 1,
        },
        error: null,
      }),
    };
    const rpc = vi.fn().mockResolvedValue({ data: { available: false }, error: null });
    vi.spyOn(websiteSnapshotSchema, 'safeParse').mockReturnValueOnce({
      success: true,
      data: minimalPublishedSnapshot,
    } as never);
    vi.spyOn(dbModule, 'adminDb').mockReturnValue({ from: () => chain, rpc } as never);
    vi.spyOn(subscriptionsService, 'resolveEffectiveForInstitute').mockResolvedValueOnce(
      makeSnapshot({
        subscription_status: 'expired',
        access_mode: 'read_only',
        business_operations_enabled: false,
        entitlements: [],
      }) as InstituteEntitlementSnapshot,
    );

    await expect(loadPublicWebsiteContext('acme-academy')).rejects.toMatchObject({
      status: 503,
      code: 'WEBSITE_TEMPORARILY_UNAVAILABLE',
    });
  });

  it('throws 404 WEBSITE_NOT_FOUND in loadPublicWebsiteContext when unavailable for non-expiration reasons', async () => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      maybeSingle: async () => ({
        data: {
          id: WEBSITE_ID,
          institute_id: INST_ID,
          slug: 'acme-academy',
          status: 'published',
          published_config: minimalPublishedSnapshot,
          published_revision: 1,
        },
        error: null,
      }),
    };
    const rpc = vi.fn().mockResolvedValue({ data: { available: false }, error: null });
    vi.spyOn(websiteSnapshotSchema, 'safeParse').mockReturnValueOnce({
      success: true,
      data: minimalPublishedSnapshot,
    } as never);
    vi.spyOn(dbModule, 'adminDb').mockReturnValue({ from: () => chain, rpc } as never);
    vi.spyOn(subscriptionsService, 'resolveEffectiveForInstitute').mockResolvedValueOnce(
      makeSnapshot({
        subscription_status: 'unsubscribed',
        access_mode: 'denied',
        business_operations_enabled: false,
        entitlements: [],
      }) as InstituteEntitlementSnapshot,
    );

    await expect(loadPublicWebsiteContext('acme-academy')).rejects.toMatchObject({
      status: 404,
      code: 'WEBSITE_NOT_FOUND',
    });
  });
});
