import { AppError } from '../../../middleware/error.middleware.js';

const MICRO_PAISE_PER_PAISE = 1_000_000n;
const SAFE_GATEWAY_INTEGER_MAX = 9_007_199_254_740_991n;

export function microPaiseToRazorpayPaise(value: string | bigint): number {
  const amount = typeof value === 'bigint' ? value : /^\d+$/.test(value) ? BigInt(value) : -1n;
  if (amount === 0n) throw new AppError(422, 'PURCHASE_AMOUNT_RANGE_INVALID', 'Razorpay amount must be positive');
  if (amount < 0n || amount % MICRO_PAISE_PER_PAISE !== 0n) {
    throw new AppError(422, 'PURCHASE_AMOUNT_PRECISION_INVALID', 'Razorpay INR purchase amount must be an exact whole paise amount');
  }
  const paise = amount / MICRO_PAISE_PER_PAISE;
  if (paise <= 0n || paise > SAFE_GATEWAY_INTEGER_MAX) {
    throw new AppError(422, 'PURCHASE_AMOUNT_RANGE_INVALID', 'Razorpay amount is outside the supported integer range');
  }
  return Number(paise);
}

export function calculatePurchaseAmounts(creditMicroPaise: string, taxRateBps: number) {
  if (!/^\d+$/.test(creditMicroPaise) || !Number.isInteger(taxRateBps) || taxRateBps < 0 || taxRateBps > 10_000) {
    throw new AppError(422, 'PURCHASE_AMOUNT_INVALID', 'Purchase amount or approved tax policy is invalid');
  }
  const credit = BigInt(creditMicroPaise);
  if (credit <= 0n) throw new AppError(422, 'PURCHASE_AMOUNT_INVALID', 'Credit purchase amount must be positive');
  const numerator = credit * BigInt(taxRateBps);
  if (numerator % 10_000n !== 0n) {
    throw new AppError(422, 'PURCHASE_TAX_PRECISION_INVALID', 'Purchase tax does not resolve to an exact micro-paise amount under the configured policy');
  }
  const tax = numerator / 10_000n;
  const payable = credit + tax;
  const payablePaise = microPaiseToRazorpayPaise(payable);
  return {
    creditMicroPaise: credit.toString(),
    taxMicroPaise: tax.toString(),
    feeMicroPaise: '0',
    payableMicroPaise: payable.toString(),
    payablePaise,
  };
}
