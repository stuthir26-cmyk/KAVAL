// Atlas Travel: a fictional travel insurer used to demonstrate Kaval end to end.
// Everything here is test data: no card is charged and no real cover is issued.
//
// The "bug" is one setting. Each release carries the payment routes the checkout
// service calls. Release r2 points checkout at /v2/authorize, which the payment
// gateway does not have, so every purchase gets HTTP 404 until the route is restored.

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { getJson, setJson, push, range, many, withLock } from "./kv";

export interface Routes {
  checkout: string;
  issuance: string;
}
export interface Release {
  id: string; // r1, r2…
  n: number;
  at: string;
  by: string;
  note: string;
  routes: Routes;
  help_label: string;
  /** Release check: probe every route in test mode before going live. */
  guard: boolean;
}
export interface Check {
  ts: string;
  release: string;
  checkout: { status: number; ms: number };
  issuance: { status: number; ms: number };
  gateway: { status: number; ms: number };
}
export interface Purchase {
  id: string; // REQ-…
  ts: string;
  quote_id: string;
  plan: string;
  premium: number;
  release: string;
  route: string;
  status: number;
  ok: boolean;
  ms: number;
  trace_id: string;
  policy?: string;
}
export interface BlockedRelease {
  ts: string;
  attempted: Routes;
  reason: string;
  by: string;
}

export const PLANS = [
  { id: "essential", name: "Essential", premium: 749, medical: "$50,000", baggage: "$500", cancellation: "$1,000" },
  { id: "explorer", name: "Explorer", premium: 1199, medical: "$150,000", baggage: "$1,500", cancellation: "$3,500" },
  { id: "premier", name: "Premier", premium: 1899, medical: "$500,000", baggage: "$3,000", cancellation: "$7,500" },
] as const;

const GOOD: Routes = { checkout: "/v1/authorize", issuance: "/v1/issue" };
const BAD: Routes = { checkout: "/v2/authorize", issuance: "/v1/issue" };
const K = {
  release: "atlas:release",
  releases: "atlas:releases",
  checks: "atlas:checks",
  purchases: "atlas:purchases",
  blocked: "atlas:blocked",
  lastCheck: "atlas:last-check",
  policy: (q: string) => `atlas:policy:${q}`,
};
export const ATLAS_KEYS = [K.release, K.releases, K.checks, K.purchases, K.blocked, K.lastCheck, "atlas:alerted", "atlas:outbox"];

const id = (p: string, n = 4) => `${p}-${randomBytes(n).toString("hex").toUpperCase()}`;
const now = () => new Date().toISOString();

// ---------- the test payment gateway

const GATEWAY_ROUTES = new Set(["/v1/authorize", "/v1/issue", "/health"]);
/** The fictional payment gateway. It only knows its v1 routes. */
export async function gateway(path: string): Promise<{ status: number; ms: number }> {
  const t0 = performance.now();
  await new Promise((r) => setTimeout(r, 15 + Math.random() * 25));
  return { status: GATEWAY_ROUTES.has(path) ? 200 : 404, ms: Math.round(performance.now() - t0) };
}

// ---------- releases

function first(): Release {
  return { id: "r1", n: 1, at: now(), by: "Atlas CI", note: "Initial release", routes: GOOD, help_label: "Help", guard: false };
}
export async function current(): Promise<Release> {
  const r = await getJson<Release>(K.release);
  if (r) return r;
  const f = first();
  await setJson(K.release, f);
  await push(K.releases, f, 50);
  return f;
}
export const releases = () => range<Release>(K.releases, 20);
export const blockedReleases = () => range<BlockedRelease>(K.blocked, 10);

async function activate(r: Release) {
  await setJson(K.release, r);
  await push(K.releases, r, 50);
}

/** Ship the faulty release: wrong payment route plus an unrelated storefront label change. */
export async function shipBadRelease(by: string): Promise<{ ok: true; release: Release } | { ok: false; reason: string; blocked: BlockedRelease }> {
  const cur = await current();
  if (cur.guard) {
    // The release check Kaval added: test every route before switching.
    for (const step of ["checkout", "issuance"] as const) {
      const res = await gateway(BAD[step]);
      if (res.status !== 200) {
        const blocked = { ts: now(), attempted: BAD, by, reason: `Release check refused it: ${step} route ${BAD[step]} returned HTTP ${res.status} in test mode.` };
        await push(K.blocked, blocked, 10);
        return { ok: false, reason: blocked.reason, blocked };
      }
    }
  }
  const r: Release = { id: `r${cur.n + 1}`, n: cur.n + 1, at: now(), by, note: "Payments v2 migration + new help link label", routes: BAD, help_label: "Support", guard: cur.guard };
  await activate(r);
  return { ok: true, release: r };
}

// Kaval's narrow permission on Atlas: a shared ops token (ATLAS_OPS_TOKEN). With it, Kaval
// can probe, read telemetry, restore a verified route, ship the demo release and turn on
// the release check. Nothing else.
export function opsToken() {
  return process.env.ATLAS_OPS_TOKEN || createHmac("sha256", process.env.KAVAL_SECRET || "kaval-dev-secret").update("atlas-ops-v1").digest("hex");
}
export const kavalRepairToken = opsToken;
export function tokenOk(t: string) {
  const a = Buffer.from(t);
  const b = Buffer.from(opsToken());
  return a.length === b.length && timingSafeEqual(a, b);
}

export type RepairResult =
  | { ok: true; before: Release; after: Release; probe: { route: string; status: number }; diff: string }
  | { ok: false; reason: string };

/**
 * Restore the checkout route from the last release where it worked.
 * Refuses if the running release moved since Kaval proposed the fix (stale fix),
 * or if the old route fails a test-mode probe.
 */
export async function restoreRoute(token: string, expectRelease: string, approvedBy: string): Promise<RepairResult> {
  if (!tokenOk(token)) return { ok: false, reason: "Atlas refused: Kaval's repair token is invalid." };
  const out = await withLock("atlas-release", async (): Promise<RepairResult> => {
    const cur = await current();
    if (cur.id !== expectRelease) return { ok: false, reason: `Atlas is now on ${cur.id}, not ${expectRelease}. The fix was not applied because the system changed.` };
    const history = await releases();
    const good = history.find((r) => r.id !== cur.id && r.routes.checkout !== cur.routes.checkout);
    if (!good) return { ok: false, reason: "No earlier release with a different checkout route." };
    const probe = await gateway(good.routes.checkout);
    if (probe.status !== 200) return { ok: false, reason: `Test-mode probe of ${good.routes.checkout} returned ${probe.status}. Not switching.` };
    const after: Release = {
      ...cur,
      id: `r${cur.n + 1}`,
      n: cur.n + 1,
      at: now(),
      by: `Kaval (approved by ${approvedBy})`,
      note: `Restore checkout payment route from ${good.id}`,
      routes: { ...cur.routes, checkout: good.routes.checkout },
    };
    await activate(after);
    return { ok: true, before: cur, after, probe: { route: good.routes.checkout, status: probe.status }, diff: `- "checkout": "${cur.routes.checkout}"\n+ "checkout": "${good.routes.checkout}"` };
  });
  return out ?? { ok: false, reason: "Another change to Atlas is in progress. Try again in a moment." };
}

/** Kaval's prevention step: turn on the release check (probe routes before go-live). */
export async function enableReleaseCheck(token: string, approvedBy: string): Promise<Release | null> {
  if (!tokenOk(token)) return null;
  const cur = await current();
  if (cur.guard) return cur;
  const r: Release = { ...cur, id: `r${cur.n + 1}`, n: cur.n + 1, at: now(), by: `Kaval (approved by ${approvedBy})`, note: "Add release check: test payment routes before go-live", guard: true };
  await activate(r);
  return r;
}

// ---------- synthetic monitor and purchases

/** One synthetic check (never issues a policy). At most one per 900 ms across all tabs. */
export async function runCheck(): Promise<Check | null> {
  const [ok] = await many([["SET", K.lastCheck, "1", "NX", "PX", 900]]);
  if (ok !== "OK") return null;
  const rel = await current();
  const [checkout, issuance, gw] = await Promise.all([gateway(rel.routes.checkout), gateway(rel.routes.issuance), gateway("/health")]);
  const c: Check = { ts: now(), release: rel.id, checkout, issuance, gateway: gw };
  await push(K.checks, c, 240);
  return c;
}
export const checks = (n = 180) => range<Check>(K.checks, n);
export const purchases = (n = 50) => range<Purchase>(K.purchases, n);

export async function checkout(quoteId: string, planId: string): Promise<Purchase> {
  const plan = PLANS.find((p) => p.id === planId) ?? PLANS[1];
  const q = quoteId.replace(/[^A-Z0-9-]/gi, "").slice(0, 24) || id("Q");
  const rel = await current();
  const t0 = performance.now();
  const p: Purchase = { id: id("REQ", 2), ts: now(), quote_id: q, plan: plan.name, premium: plan.premium, release: rel.id, route: rel.routes.checkout, status: 0, ok: false, ms: 0, trace_id: randomBytes(8).toString("hex") };
  const auth = await gateway(rel.routes.checkout);
  p.status = auth.status;
  if (auth.status === 200) {
    const issue = await gateway(rel.routes.issuance);
    p.status = issue.status;
    if (issue.status === 200) {
      // One quote can only ever produce one policy, however many times Pay is pressed.
      const policy = id("AT");
      const [set] = await many([["SET", K.policy(q), policy, "NX"]]);
      p.policy = set === "OK" ? policy : ((await many([["GET", K.policy(q)]]))[0] as string);
      p.ok = true;
    }
  }
  p.ms = Math.round(performance.now() - t0);
  await push(K.purchases, p, 200);
  return p;
}

export async function resetAtlas() {
  const { del } = await import("./kv");
  await del(...ATLAS_KEYS);
}

/** Everything Kaval reads to investigate: checks, purchases and release history. */
export async function opsTelemetry() {
  const [cks, buys, rels, blocked, rel] = await Promise.all([checks(150), purchases(80), releases(), blockedReleases(), current()]);
  return { checks: cks, purchases: buys, releases: rels, blocked, release: rel };
}
export type OpsTelemetry = Awaited<ReturnType<typeof opsTelemetry>>;
