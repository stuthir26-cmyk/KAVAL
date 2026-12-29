// What Atlas charges, in rupees. Kept apart from the server so a release can change prices alone.

export const BASE = { Essential: 749, Explorer: 1199, Signature: 1899 };

// Launch offer: percent off.
const OFFERS = { Essential: { percent: 5 }, Explorer: { percent: 10 } };

/** Price of a plan. `factor` comes from the risk service: 1 is a normal trip. */
export function priceFor(plan, factor) {
  const full = BASE[plan] * factor;
  const offer = OFFERS[plan];
  return Math.round(full * (1 - offer.percent / 100));
}
