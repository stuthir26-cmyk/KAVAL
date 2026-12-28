// What Atlas charges, in rupees. Kept apart from the server so a release can change prices alone.

export const BASE = { Essential: 749, Explorer: 1199, Signature: 1899 };

/** Price of a plan. `factor` comes from the risk service: 1 is a normal trip. */
export function priceFor(plan, factor) {
  return Math.round(BASE[plan] * factor);
}
