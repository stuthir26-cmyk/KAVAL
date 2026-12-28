import { check, id } from "../../shared";
import { seats, type Attempt, type Hold, type Release } from "../contract";
export type Ledger = {
  customers: Record<string, string>;
  holds: Hold[];
  attempts: Attempt[];
};
export function empty(): Ledger {
  return { customers: {}, holds: [], attempts: [] };
}
export function inventory(db: Ledger, now: number) {
  const taken = db.attempts.filter((a) => a.ticket).map((a) => a.seat);
  const held = db.holds
    .filter((h) => h.expires > now && !taken.includes(h.seat))
    .map((h) => h.seat);
  return { taken, held };
}
export function hold(
  db: Ledger,
  release: Release,
  key: string,
  seat: string,
  now: number,
): Hold {
  check(seats.includes(seat), "Choose a seat.", 400);
  const booking = db.customers[key] ?? id("BK");
  check(
    !db.attempts.some((a) => a.booking === booking && a.ticket),
    "Already booked.",
  );
  const existing = db.holds.find(
    (h) => h.booking === booking && h.expires > now,
  );
  if (existing) {
    check(existing.seat === seat, "You already hold another seat.");
    return existing;
  }
  const { held, taken } = inventory(db, now);
  check(
    !held.includes(seat) && !taken.includes(seat),
    "Seat unavailable. Choose another seat.",
  );
  db.customers[key] = booking;
  const h = {
    booking,
    hold: id("HOLD"),
    seat,
    created: now,
    expires: now + release.seconds * 1000,
    seconds: release.seconds,
    version: release.version,
  };
  db.holds.push(h);
  return h;
}
// A shopper may relinquish their own unconfirmed hold, never a ticket.
export function relinquish(db: Ledger, key: string, ref: string) {
  const index = db.holds.findIndex(
    (h) => h.hold === ref && h.booking === db.customers[key],
  );
  check(index >= 0, "This hold does not belong to this session.", 403);
  check(
    !db.attempts.some((a) => a.hold === ref),
    "This hold has already been checked out.",
  );
  db.holds.splice(index, 1);
}

export function confirm(
  db: Ledger,
  key: string,
  ref: string,
  now: number,
): Attempt {
  const h = db.holds.find(
    (h) => h.hold === ref && h.booking === db.customers[key],
  );
  check(h, "This hold does not belong to this session.", 403);
  const previous = db.attempts.find((a) => a.hold === ref);
  if (previous) return previous;
  const expired = now >= h.expires;
  if (!expired)
    check(
      !db.attempts.some(
        (a) => a.ticket && (a.seat === h.seat || a.booking === h.booking),
      ),
      "Already sold.",
    );
  const result: Attempt = {
    ...h,
    at: now,
    ref: id("REQ"),
    outcome: expired ? "expired" : "confirmed",
    ticket: expired ? undefined : id("NS"),
  };
  db.attempts.push(result);
  return result;
}
// Use the observed delay against both release versions, never the live inventory.
export function compareDelay(failed: Release, baseline: Release, a: Attempt) {
  const delay = a.at - a.created;
  const run = (release: Release) => {
    const attempt = simulate(release, delay);
    return {
      version: release.version,
      seconds: release.seconds,
      outcome: attempt.outcome,
    };
  };
  const before = run(failed),
    restored = run(baseline);
  return {
    delay,
    before,
    restored,
    verified:
      before.outcome === "expired" &&
      restored.outcome === "confirmed" &&
      a.version === failed.version &&
      a.outcome === "expired",
  };
}
// Isolated inventory, identical sales code. Tests can replay recorded elapsed times.
export function simulate(release: Release, elapsed?: number) {
  const db = empty(),
    h = hold(db, release, "probe", "B12", Date.now());
  return confirm(
    db,
    "probe",
    h.hold,
    elapsed === undefined ? Date.now() : h.created + elapsed,
  );
}
