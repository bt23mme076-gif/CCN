// Shared by the server (what is actually charged) and the UI (the preview), so
// both always agree. Discount is on the plan price only — never on a bundled
// due — and is rounded to whole rupees so the shown total matches the charge.
export function couponDiscountPaise(pricePaise: number, percent: number, maxDiscountPaise = 0): number {
  if (!(percent > 0) || !(pricePaise > 0)) return 0;
  let discount = Math.round((pricePaise * percent) / 100 / 100) * 100;
  if (maxDiscountPaise > 0) discount = Math.min(discount, maxDiscountPaise);
  return Math.max(0, Math.min(discount, pricePaise));
}

export interface AppliedCoupon {
  code: string;
  percent: number;
  maxDiscountPaise: number;
}
