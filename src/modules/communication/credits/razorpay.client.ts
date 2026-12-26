import { Buffer } from 'node:buffer';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { RazorpayConfig } from '../../../config/razorpay.js';

export type RazorpayOrder = { id: string; amount: number; currency: string; receipt: string; status: 'created' | 'attempted' | 'paid' };
export type RazorpayPayment = { id: string; order_id: string | null; amount: number; currency: string; status: 'created' | 'authorized' | 'captured' | 'refunded' | 'failed'; captured: boolean };
export type RazorpayCreateOrder = { amount: number; currency: 'INR'; receipt: string; notes: { purpose: 'communication_credit_purchase'; purchase_id: string } };
export type RazorpayFetch = (url: string, init: RequestInit) => Promise<Response>;

export class RazorpayClient {
  constructor(private readonly config: RazorpayConfig, private readonly fetcher: RazorpayFetch = fetch) {}

  async createOrder(input: RazorpayCreateOrder): Promise<RazorpayOrder> {
    const value = await this.request('/orders', { method: 'POST', body: JSON.stringify(input) });
    return parseOrder(value);
  }

  async fetchOrder(orderId: string): Promise<RazorpayOrder> {
    const value = await this.request(`/orders/${encodeURIComponent(orderId)}`, { method: 'GET' });
    return parseOrder(value);
  }

  async fetchOrdersByReceipt(receipt: string): Promise<RazorpayOrder[]> {
    const query = new URLSearchParams({ receipt, count: '100' });
    const value = await this.request(`/orders?${query.toString()}`, { method: 'GET' });
    if (!isRecord(value) || !Array.isArray(value.items)) throw new Error('RAZORPAY_RESPONSE_INVALID');
    return (value.items as unknown[]).map(parseOrder);
  }

  async fetchPayment(paymentId: string): Promise<RazorpayPayment> {
    const value = await this.request(`/payments/${encodeURIComponent(paymentId)}`, { method: 'GET' });
    return parsePayment(value);
  }

  async fetchPaymentsForOrder(orderId: string): Promise<RazorpayPayment[]> {
    const value = await this.request(`/orders/${encodeURIComponent(orderId)}/payments`, { method: 'GET' });
    if (!isRecord(value) || !Array.isArray(value.items)) throw new Error('RAZORPAY_RESPONSE_INVALID');
    return value.items.map(parsePayment);
  }

  private async request(path: string, init: RequestInit): Promise<unknown> {
    const authorization = Buffer.from(`${this.config.keyId}:${this.config.keySecret}`).toString('base64');
    let response: Response;
    try {
      response = await this.fetcher(`https://api.razorpay.com/v1${path}`, {
        ...init,
        signal: AbortSignal.timeout(this.config.timeoutMs),
        headers: { authorization: `Basic ${authorization}`, 'content-type': 'application/json', accept: 'application/json' },
      });
    } catch {
      throw new Error('RAZORPAY_NETWORK_OR_TIMEOUT');
    }
    let payload: unknown;
    try { payload = await response.json(); } catch { throw new Error('RAZORPAY_RESPONSE_INVALID'); }
    if (!response.ok) throw new Error(`RAZORPAY_HTTP_${response.status}`);
    return payload;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null && !Array.isArray(value); }
function parseOrder(value: unknown): RazorpayOrder {
  if (!isRecord(value) || typeof value.id !== 'string' || !Number.isSafeInteger(value.amount) || typeof value.currency !== 'string'
    || typeof value.receipt !== 'string' || !['created', 'attempted', 'paid'].includes(String(value.status))) throw new Error('RAZORPAY_RESPONSE_INVALID');
  return value as unknown as RazorpayOrder;
}
function parsePayment(value: unknown): RazorpayPayment {
  if (!isRecord(value) || typeof value.id !== 'string' || (value.order_id !== null && typeof value.order_id !== 'string')
    || !Number.isSafeInteger(value.amount) || typeof value.currency !== 'string' || typeof value.captured !== 'boolean'
    || !['created', 'authorized', 'captured', 'refunded', 'failed'].includes(String(value.status))) throw new Error('RAZORPAY_RESPONSE_INVALID');
  return value as unknown as RazorpayPayment;
}

export function verifyCheckoutSignature(orderId: string, paymentId: string, signature: string, keySecret: string): boolean {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(orderId) || !/^[A-Za-z0-9_-]{1,128}$/.test(paymentId) || !/^[a-fA-F0-9]{64}$/.test(signature)) return false;
  const expected = createHmac('sha256', keySecret).update(`${orderId}|${paymentId}`).digest();
  const supplied = Buffer.from(signature, 'hex');
  return expected.length === supplied.length && timingSafeEqual(expected, supplied);
}

export function verifyRazorpayWebhookSignature(rawBody: Buffer, signature: string | undefined, webhookSecret: string): boolean {
  if (!signature || !/^[a-fA-F0-9]{64}$/.test(signature)) return false;
  const expected = createHmac('sha256', webhookSecret).update(rawBody).digest();
  const supplied = Buffer.from(signature, 'hex');
  return expected.length === supplied.length && timingSafeEqual(expected, supplied);
}
