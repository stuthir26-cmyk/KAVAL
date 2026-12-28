// Public references identify bookings. Only the shopper's private key permits a retry.
export const seats = [..."ABCDE"].flatMap((row) =>
  Array.from({ length: 12 }, (_, i) => row + (i + 1)),
);
export const minimum = 30;
export const normal = 300;
export const eventId = "night-shift";
export type Release = {
  version: string;
  seconds: number;
  label: string;
  at: number;
  guarded: boolean;
};
export type Hold = {
  booking: string;
  seat: string;
  hold: string;
  created: number;
  expires: number;
  version: string;
  seconds: number;
};
export type Attempt = Hold & {
  ref: string;
  at: number;
  outcome: "expired" | "confirmed";
  ticket?: string;
};
export type Inventory = {
  run: string;
  event: string;
  now: number;
  active: Release;
  taken: string[];
  held: string[];
};
export type Probe = {
  version: string;
  ref: string;
  created: number;
  expires: number;
  at: number;
  passed: boolean;
};
export type Audit = { actor: string; action: string; at: number };
export type State = {
  run: string;
  active: Release;
  baseline: Release;
  failed?: Release;
  paired: boolean;
  grant?: string;
  restored?: Release;
  verification?: Probe;
  released?: Release;
  blocked?: string;
  attempts: Attempt[];
  audit: Audit[];
};
export type Proposal = {
  incident: string;
  run: string;
  version: string;
  from: number;
  to: number;
};
export const incidentFor = (a: Attempt) => "INC-" + a.ref.slice(4);
export function diagnosed(s: State) {
  const bad = s.failed;
  if (!bad || bad.seconds >= minimum || s.baseline.seconds < minimum) return;
  return s.attempts.find(
    (a) =>
      a.version === bad.version &&
      a.outcome === "expired" &&
      a.seconds === bad.seconds &&
      a.expires - a.created === a.seconds * 1000 &&
      a.at >= a.expires &&
      a.at - a.created < s.baseline.seconds * 1000,
  );
}
export function proposed(s: State): Proposal | undefined {
  const first = diagnosed(s);
  if (first && s.failed?.version === s.active.version && !s.restored)
    return {
      incident: incidentFor(first),
      run: s.run,
      version: s.active.version,
      from: s.active.seconds,
      to: s.baseline.seconds,
    };
}
export function verified(s: State) {
  const p = s.verification,
    r = s.restored;
  return !!(
    p?.passed &&
    r &&
    p.version === r.version &&
    p.created >= r.at &&
    p.at >= p.created &&
    p.expires === p.created + r.seconds * 1000 &&
    p.at < p.expires &&
    (s.active.version === r.version || s.released)
  );
}
export function outcomes(s: State) {
  const seen = new Set<string>();
  return s.attempts
    .filter((a) => {
      if (a.outcome !== "expired" || seen.has(a.booking)) return false;
      seen.add(a.booking);
      return true;
    })
    .map((a) => {
      const success = s.attempts.find(
        (b) => b.booking === a.booking && b.ticket && b.at >= a.at,
      );
      return {
        booking: a.booking,
        seat: a.seat,
        ticket: success?.ticket,
        finalSeat: success?.seat,
        status: success
          ? a.seat === success.seat
            ? "Recovered"
            : "Rebooked"
          : "Pending",
      };
    });
}
