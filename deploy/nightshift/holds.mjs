// How long a seat stays reserved for a customer who is paying.
// Kept apart from the server so a release can change the rule alone.

const HOLD_SECONDS = 300;

/** When a hold made at `now` ends. Both are in milliseconds. */
export function holdUntil(seat, now) {
  return now + HOLD_SECONDS * 1000;
}
