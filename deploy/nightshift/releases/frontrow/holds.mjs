// How long a seat stays reserved for a customer who is paying.
// Kept apart from the server so a release can change the rule alone.

const HOLD_SECONDS = { front: 600, standard: 300 };

/** When a hold made at `now` ends. Both are in milliseconds. */
export function holdUntil(seat, now) {
  const area = /^[AB]/.test(seat) ? "front" : "standard";
  return now + HOLD_SECONDS[area];
}
