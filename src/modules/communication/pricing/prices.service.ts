import { z } from 'zod';
import { adminDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import { logger } from '../../../shared/logger.js';
import type { Database } from '../../../types/supabase.js';

type Price = Database['public']['Tables']['communication_prices']['Row'];
const dbError = () => new AppError(500, 'COMMUNICATION_PRICING_UNAVAILABLE', 'Unable to access communication pricing');
const priceId = z.uuid();
const filterSchema = z.object({
  channel: z.enum(['email', 'sms', 'whatsapp']).optional(),
  provider: z.enum(['resend', 'smtp', 'msg91', 'meta_cloud']).optional(),
  category: z.string().trim().min(1).max(40).optional(),
  destination_scope: z.string().regex(/^(GLOBAL|[A-Z]{2})$/).optional(),
  status: z.enum(['active', 'scheduled', 'retired']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(100000).default(0),
}).strict();
export type PriceFilters = z.infer<typeof filterSchema>;

export function parsePriceFilters(input: unknown): PriceFilters { return filterSchema.parse(input); }

export async function listPlatformCommunicationPrices(filters: PriceFilters) {
  let query = adminDb().from('communication_prices').select('*', { count: 'exact' });
  if (filters.channel) query = query.eq('channel', filters.channel);
  if (filters.provider) query = query.eq('provider', filters.provider);
  if (filters.category) query = query.eq('category', filters.category);
  if (filters.destination_scope) query = query.eq('destination_scope', filters.destination_scope);
  if (filters.status) query = query.eq('status', filters.status);
  const { data, error, count } = await query.order('created_at', { ascending: false }).order('version', { ascending: false }).range(filters.offset, filters.offset + filters.limit - 1);
  if (error) throw dbError();
  return { prices: data ?? [], pagination: { total: count ?? 0, limit: filters.limit, offset: filters.offset } };
}

export async function getPlatformCommunicationPrice(id: string) {
  const parsedId = priceId.parse(id);
  const { data, error } = await adminDb().from('communication_prices').select('*').eq('id', parsedId).maybeSingle();
  if (error) throw dbError();
  if (!data) throw new AppError(404, 'COMMUNICATION_PRICE_NOT_FOUND', 'Communication price not found');
  return data;
}

export const createPriceSchema = z.object({
  channel: z.enum(['email', 'sms', 'whatsapp']),
  provider: z.enum(['resend', 'smtp', 'msg91', 'meta_cloud']),
  provider_ownership_model: z.enum(['managed', 'institute']),
  destination_scope: z.string().regex(/^(GLOBAL|[A-Z]{2})$/).default('GLOBAL'),
  category: z.string().trim().regex(/^[a-z][a-z0-9_]{0,39}$/).default('standard'),
  billable_unit: z.enum(['email_recipient', 'sms_segment', 'whatsapp_message']),
  currency: z.literal('INR').default('INR'),
  provider_cost_micro_units: z.string().regex(/^(0|[1-9][0-9]{0,15})$/).refine((value) => BigInt(value) <= BigInt(Number.MAX_SAFE_INTEGER), 'Value exceeds the supported exact integer range').nullable().optional(),
  provider_cost_currency: z.string().regex(/^[A-Z]{3}$/).nullable().optional(),
  selling_price_micro_paise: z.string().regex(/^(0|[1-9][0-9]{0,15})$/).refine((value) => BigInt(value) <= BigInt(Number.MAX_SAFE_INTEGER), 'Value exceeds the supported exact integer range').nullable().optional(),
  effective_from: z.iso.datetime({ offset: true }),
  effective_to: z.iso.datetime({ offset: true }).nullable().optional(),
}).strict().superRefine((value, ctx) => {
  if ((value.provider_cost_micro_units == null) !== (value.provider_cost_currency == null)) ctx.addIssue({ code: 'custom', path: ['provider_cost_currency'], message: 'Provider cost amount and currency must be supplied together' });
  if (value.provider_ownership_model === 'managed' && value.selling_price_micro_paise == null) ctx.addIssue({ code: 'custom', path: ['selling_price_micro_paise'], message: 'Managed provider prices require a selling price' });
  if (value.provider_ownership_model === 'institute' && value.selling_price_micro_paise != null) ctx.addIssue({ code: 'custom', path: ['selling_price_micro_paise'], message: 'Institute-owned provider prices cannot include a StudentConnect selling price' });
  if (value.provider_ownership_model === 'institute' && value.provider_cost_micro_units != null) ctx.addIssue({ code: 'custom', path: ['provider_cost_micro_units'], message: 'Institute-owned provider costs are not collected by StudentConnect' });
  if (value.channel === 'email' && value.billable_unit !== 'email_recipient') ctx.addIssue({ code: 'custom', path: ['billable_unit'], message: 'Email prices use email_recipient units' });
  if (value.channel === 'sms' && value.billable_unit !== 'sms_segment') ctx.addIssue({ code: 'custom', path: ['billable_unit'], message: 'SMS prices use sms_segment units' });
  if (value.channel === 'whatsapp' && value.billable_unit !== 'whatsapp_message') ctx.addIssue({ code: 'custom', path: ['billable_unit'], message: 'WhatsApp prices use whatsapp_message units' });
});
export type CreatePriceInput = z.infer<typeof createPriceSchema>;

export function calculateGrossEstimateMicroPaise(unitPriceMicroPaise: string | number, units: number): string {
  const rawPrice = String(unitPriceMicroPaise);
  if (!/^(0|[1-9][0-9]{0,15})$/.test(rawPrice)) throw new AppError(400, 'COMMUNICATION_ESTIMATE_INVALID', 'Estimate units or unit price are invalid');
  const price = BigInt(rawPrice);
  if (price > BigInt(Number.MAX_SAFE_INTEGER) || !Number.isSafeInteger(units) || units < 0) {
    throw new AppError(400, 'COMMUNICATION_ESTIMATE_INVALID', 'Estimate units or unit price are invalid');
  }
  return String(price * BigInt(units));
}

export async function createCommunicationPrice(actorId: string, input: CreatePriceInput) {
  const { data, error } = await adminDb().rpc('service_create_communication_price', {
    p_actor_platform_auth_id: actorId,
    p_channel: input.channel,
    p_provider: input.provider,
    p_provider_ownership_model: input.provider_ownership_model,
    p_destination_scope: input.destination_scope,
    p_category: input.category,
    p_billable_unit: input.billable_unit,
    p_currency: input.currency,
    p_provider_cost_micro_units: input.provider_cost_micro_units == null ? null : Number(input.provider_cost_micro_units),
    p_provider_cost_currency: input.provider_cost_currency ?? null,
    p_selling_price_micro_paise: input.selling_price_micro_paise == null ? null : Number(input.selling_price_micro_paise),
    p_effective_from: input.effective_from,
    p_effective_to: input.effective_to ?? null,
  });
  if (error) {
    if (error.code === '23P01') throw new AppError(409, 'COMMUNICATION_PRICE_OVERLAP', 'An effective price already exists for this exact pricing scope');
    if (error.code === '23514' || error.code === '22023') throw new AppError(400, 'COMMUNICATION_PRICE_INVALID', 'Communication price details are invalid');
    throw dbError();
  }
  const price = data as unknown as Price;
  logger.info({ action: 'communication_price_created', priceId: price.id, version: price.version, channel: price.channel, provider: price.provider, ownershipModel: price.provider_ownership_model, actorId });
  return price;
}

export async function retireCommunicationPrice(actorId: string, id: string, reason: string) {
  const parsedId = priceId.parse(id);
  const { data, error } = await adminDb().rpc('service_retire_communication_price', {
    p_actor_platform_auth_id: actorId, p_price_id: parsedId, p_reason: reason,
  });
  if (error?.code === 'P0002') throw new AppError(404, 'COMMUNICATION_PRICE_NOT_FOUND', 'Communication price is not active or scheduled');
  if (error?.code === '22023' || error?.code === '42501') throw new AppError(400, 'COMMUNICATION_PRICE_RETIREMENT_INVALID', 'A valid retirement reason and actor are required');
  if (error || !data) throw dbError();
  const price = data as unknown as Price;
  logger.info({ action: 'communication_price_retired', priceId: price.id, version: price.version, channel: price.channel, provider: price.provider, actorId });
  return price;
}

export async function activateCommunicationPrice(actorId: string, id: string) {
  const parsedId = priceId.parse(id);
  const { data, error } = await adminDb().rpc('service_activate_communication_price', {
    p_actor_platform_auth_id: actorId, p_price_id: parsedId,
  });
  if (error?.code === 'P0002') throw new AppError(409, 'COMMUNICATION_PRICE_NOT_ACTIVATABLE', 'Only an effective scheduled price can be activated');
  if (error) throw dbError();
  const price = data as unknown as Price;
  logger.info({ action: 'communication_price_activated', priceId: price.id, version: price.version, channel: price.channel, provider: price.provider, actorId });
  return price;
}

export async function resolveCommunicationPrice(input: {
  channel: 'email' | 'sms' | 'whatsapp'; provider: string; ownership: 'managed' | 'institute';
  destinationCountry?: string | null; category: string; billableUnit: 'email_recipient' | 'sms_segment' | 'whatsapp_message'; at?: string;
}) {
  const at = input.at ?? new Date().toISOString();
  const countries = input.destinationCountry ? [input.destinationCountry.toUpperCase(), 'GLOBAL'] : ['GLOBAL'];
  const { data, error } = await adminDb().from('communication_prices').select('*')
    .eq('channel', input.channel).eq('provider', input.provider).eq('provider_ownership_model', input.ownership)
    .in('destination_scope', countries).eq('category', input.category).eq('billable_unit', input.billableUnit)
    .in('status', ['active', 'scheduled']).lte('effective_from', at)
    .or(`effective_to.is.null,effective_to.gt.${at}`)
    .order('effective_from', { ascending: false }).order('destination_scope', { ascending: false }).limit(2);
  if (error) throw dbError();
  const effective = data ?? [];
  if (!effective.length) return { available: false as const, reason: 'PRICE_NOT_CONFIGURED' as const, price: null };
  const exact = input.destinationCountry ? effective.find((price) => price.destination_scope === input.destinationCountry!.toUpperCase()) : undefined;
  const price = exact ?? effective.find((candidate) => candidate.destination_scope === 'GLOBAL') ?? null;
  if (!price) return { available: false as const, reason: 'PRICE_NOT_CONFIGURED' as const, price: null };
  return { available: true as const, reason: null, price };
}
