import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { calculatePurchaseAmounts, microPaiseToRazorpayPaise } from '../src/modules/communication/credits/money.js';
import { RazorpayClient, verifyCheckoutSignature, verifyRazorpayWebhookSignature } from '../src/modules/communication/credits/razorpay.client.js';
import type { RazorpayConfig } from '../src/config/razorpay.js';

const config: RazorpayConfig = { mode: 'test', keyId: 'rzp_test_public', keySecret: 'local-secret', webhookSecret: 'webhook-secret', timeoutMs: 1000 };

describe('COM-BE-18 Razorpay credit purchases', () => {
  it('converts exact micro-paise to paise without rounding', () => {
    expect(microPaiseToRazorpayPaise('1000000')).toBe(1);
    expect(() => microPaiseToRazorpayPaise('1000001')).toThrow(/whole paise/);
    expect(() => microPaiseToRazorpayPaise('0')).toThrow(/positive/);
  });

  it('calculates configured tax with integer arithmetic and rejects fractional tax precision', () => {
    expect(calculatePurchaseAmounts('100000000', 1800)).toEqual({
      creditMicroPaise: '100000000', taxMicroPaise: '18000000', feeMicroPaise: '0', payableMicroPaise: '118000000', payablePaise: 118,
    });
    expect(() => calculatePurchaseAmounts('1000001', 1800)).toThrow(/exact micro-paise/);
  });

  it('uses constant-time HMAC verification for checkout and exact raw webhook bytes', () => {
    const checkout = createHmac('sha256', config.keySecret).update('order_1|pay_1').digest('hex');
    expect(verifyCheckoutSignature('order_1', 'pay_1', checkout, config.keySecret)).toBe(true);
    expect(verifyCheckoutSignature('order_2', 'pay_1', checkout, config.keySecret)).toBe(false);
    const raw = Buffer.from('{"event":"payment.captured"}');
    const webhook = createHmac('sha256', config.webhookSecret).update(raw).digest('hex');
    expect(verifyRazorpayWebhookSignature(raw, webhook, config.webhookSecret)).toBe(true);
    expect(verifyRazorpayWebhookSignature(Buffer.from(`${raw.toString()} `), webhook, config.webhookSecret)).toBe(false);
  });

  it('validates server-side order creation response before returning it', async () => {
    const client = new RazorpayClient(config, async (_url, init) => {
      expect(init.method).toBe('POST');
      expect(JSON.parse(String(init.body))).toMatchObject({ amount: 118, currency: 'INR', receipt: 'sc123' });
      return new Response(JSON.stringify({ id: 'order_123', amount: 118, currency: 'INR', receipt: 'sc123', status: 'created' }), { status: 200 });
    });
    await expect(client.createOrder({ amount: 118, currency: 'INR', receipt: 'sc123', notes: { purpose: 'communication_credit_purchase', purchase_id: 'purchase-id' } })).resolves.toMatchObject({ id: 'order_123', amount: 118 });
  });
});
