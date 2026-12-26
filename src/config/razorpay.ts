import { env } from './env.js';

export type RazorpayMode = 'test' | 'live';
export type RazorpayConfig = { mode: RazorpayMode; keyId: string; keySecret: string; webhookSecret: string; timeoutMs: number };

export function getRazorpayConfig(): RazorpayConfig | null {
  if (env.RAZORPAY_MODE === 'disabled') return null;
  const { RAZORPAY_KEY_ID: keyId, RAZORPAY_KEY_SECRET: keySecret, RAZORPAY_WEBHOOK_SECRET: webhookSecret } = env;
  const prefix = env.RAZORPAY_MODE === 'test' ? 'rzp_test_' : 'rzp_live_';
  if (!keyId || !keyId.startsWith(prefix) || !keySecret || !webhookSecret) return null;
  if (env.NODE_ENV === 'production' && env.RAZORPAY_MODE !== 'live') return null;
  if (env.NODE_ENV !== 'production' && env.RAZORPAY_MODE === 'live') return null;
  return { mode: env.RAZORPAY_MODE, keyId, keySecret, webhookSecret, timeoutMs: 8_000 };
}

export function getCreditPurchasePolicy() {
  if (!env.COMMUNICATION_CREDIT_PURCHASES_ENABLED) return null;
  const config = getRazorpayConfig();
  const min = env.COMMUNICATION_CREDIT_PURCHASE_MIN_MICRO_PAISE;
  const max = env.COMMUNICATION_CREDIT_PURCHASE_MAX_MICRO_PAISE;
  const taxBps = env.COMMUNICATION_CREDIT_PURCHASE_TAX_BPS;
  const taxPolicyVersion = env.COMMUNICATION_CREDIT_PURCHASE_TAX_POLICY_VERSION;
  if (!config || !min || !max || taxBps === undefined || !taxPolicyVersion) return null;
  const minValue = BigInt(min); const maxValue = BigInt(max); const taxRateBps = Number(taxBps);
  if (minValue <= 0n || maxValue < minValue || maxValue > 9_007_199_254_740_991n || taxRateBps > 10_000 || taxPolicyVersion.length > 80) return null;
  return { config, minimumCreditMicroPaise: minValue, maximumCreditMicroPaise: maxValue, taxRateBps, taxPolicyVersion };
}
