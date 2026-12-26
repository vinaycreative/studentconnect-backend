import { Router, type Request } from 'express';
import { z } from 'zod';
import { requireInstituteAuthorization } from '../../../middleware/institute-authorization.middleware.js';
import { requirePlatformAuth } from '../../../middleware/platform-auth.middleware.js';
import { requireAnyPlatformPermission, requirePlatformPermission } from '../../../middleware/platform-rbac.middleware.js';
import { AppError } from '../../../middleware/error.middleware.js';
import { resolveInstituteChannelProvider } from '../providers/resolver.service.js';
import { resolveCommunicationEntitlements, isCommunicationEntitled } from './entitlements.service.js';
import {
  activateCommunicationPrice, createCommunicationPrice, createPriceSchema, getPlatformCommunicationPrice, listPlatformCommunicationPrices,
  parsePriceFilters, resolveCommunicationPrice, retireCommunicationPrice,
} from './prices.service.js';

const channelSchema = z.enum(['email', 'sms', 'whatsapp']);
const platformAuth = requirePlatformAuth;
const priceManager = requirePlatformPermission('plans.manage');
const priceReader = requireAnyPlatformPermission('communication.platform.read', 'plans.manage');
const instituteRead = requireInstituteAuthorization({ permissions: ['communication.requests.read'] });

function actorId(req: Request): string {
  if (!req.platformAuth?.authId) throw new AppError(401, 'UNAUTHENTICATED', 'Platform authentication required');
  return req.platformAuth.authId;
}

export const platformCommunicationPricingRouter = Router();
platformCommunicationPricingRouter.get('/', platformAuth, priceReader, async (req, res) => {
  const data = await listPlatformCommunicationPrices(parsePriceFilters(req.query));
  res.json({ data: { prices: data.prices }, pagination: data.pagination });
});
platformCommunicationPricingRouter.get('/:priceId', platformAuth, priceReader, async (req, res) => {
  const price = await getPlatformCommunicationPrice(z.uuid().parse(req.params.priceId));
  res.json({ data: { price } });
});
platformCommunicationPricingRouter.post('/', platformAuth, priceManager, async (req, res) => {
  const price = await createCommunicationPrice(actorId(req), createPriceSchema.parse(req.body ?? {}));
  res.status(201).json({ data: { price } });
});
platformCommunicationPricingRouter.post('/:priceId/retire', platformAuth, priceManager, async (req, res) => {
  const input = z.object({ reason: z.string().trim().min(10).max(500) }).strict().parse(req.body ?? {});
  const price = await retireCommunicationPrice(actorId(req), z.uuid().parse(req.params.priceId), input.reason);
  res.json({ data: { price } });
});
platformCommunicationPricingRouter.post('/:priceId/activate', platformAuth, priceManager, async (req, res) => {
  const price = await activateCommunicationPrice(actorId(req), z.uuid().parse(req.params.priceId));
  res.json({ data: { price } });
});

export const instituteCommunicationPricingRouter = Router({ mergeParams: true });
instituteCommunicationPricingRouter.get('/communication/entitlements', ...instituteRead, async (req, res) => {
  const result = await resolveCommunicationEntitlements(req.instituteContext!.instituteId);
  res.json({ data: result });
});

const institutePriceQuery = z.object({
  channel: channelSchema,
  destination_country: z.string().regex(/^[A-Z]{2}$/).optional(),
  category: z.string().trim().regex(/^[a-z][a-z0-9_]{0,39}$/),
  billable_unit: z.enum(['email_recipient', 'sms_segment', 'whatsapp_message']),
  effective_at: z.iso.datetime({ offset: true }).optional(),
}).strict();

instituteCommunicationPricingRouter.get('/communication/prices', ...instituteRead, async (req, res) => {
  const input = institutePriceQuery.parse(req.query);
  const instituteId = req.instituteContext!.instituteId;
  const entitlements = await resolveCommunicationEntitlements(instituteId);
  const provider = await resolveInstituteChannelProvider(instituteId, input.channel);
  const entitlement = provider.ownership_model
    ? isCommunicationEntitled(entitlements, input.channel, provider.ownership_model)
    : false;
  if (!entitlement) {
    res.json({ data: { available: false, reason: provider.ownership_model ? 'PROVIDER_OWNERSHIP_NOT_ENTITLED' : 'PROVIDER_NOT_AVAILABLE', price: null, external_billing_responsibility: provider.ownership_model === 'institute' ? 'institute' : null } });
    return;
  }
  const result = await resolveCommunicationPrice({
    channel: input.channel,
    provider: provider.provider!,
    ownership: provider.ownership_model!,
    destinationCountry: input.destination_country,
    category: input.category,
    billableUnit: input.billable_unit,
    at: input.effective_at,
  });
  if (!result.available || !result.price) {
    res.json({ data: { available: false, reason: result.reason, price: null, external_billing_responsibility: provider.ownership_model === 'institute' ? 'institute' : 'studentconnect' } });
    return;
  }
  res.json({ data: {
    available: true,
    reason: null,
    external_billing_responsibility: provider.ownership_model === 'institute' ? 'institute' : 'studentconnect',
    price: {
      id: result.price.id,
      version: result.price.version,
      channel: result.price.channel,
      provider: result.price.provider,
      provider_ownership_model: result.price.provider_ownership_model,
      destination_scope: result.price.destination_scope,
      category: result.price.category,
      billable_unit: result.price.billable_unit,
      currency: result.price.currency,
      selling_price_micro_paise: result.price.selling_price_micro_paise === null ? null : String(result.price.selling_price_micro_paise),
      effective_from: result.price.effective_from,
      effective_to: result.price.effective_to,
    },
  } });
});
