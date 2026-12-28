import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import {
  assets,
  check,
  home,
  healthyCount,
  id,
  internal,
  listen,
  now,
  read,
  shop,
  steps,
  provider,
  Failure,
  type Revision,
  type Snapshot,
  type Purchase,
  type Reading,
} from "./shared";
import {
  candidate,
  first,
  probe,
  publish,
  verify,
  verifyCandidate,
  type Proof,
} from "./delivery";

const db = new DatabaseSync(join(home, "insurer.sqlite"));
db.exec(
  "PRAGMA journal_mode = WAL; CREATE TABLE IF NOT EXISTS quotes (id TEXT PRIMARY KEY, plan TEXT, price INTEGER, policy TEXT UNIQUE); CREATE TABLE IF NOT EXISTS runs (id TEXT PRIMARY KEY, data TEXT)",
);
const plans = { Essential: 749, Explorer: 1199, Signature: 1899 };
type Store = Snapshot & { failed?: Revision; proof?: Proof; blocked?: string };
function fresh(): Store {
  const run = id("RUN");
  return {
    run,
    active: first(run),
    previous: null,
    repaired: false,
    protected: false,
    samples: [],
    attempts: [],
  };
}
const last = db
  .prepare("SELECT data FROM runs ORDER BY rowid DESC LIMIT 1")
  .get();
let site: Store = last ? JSON.parse(String(last.data)) : fresh();
const save = () =>
  db
    .prepare(
      "INSERT INTO runs VALUES (?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data",
    )
    .run(site.run, JSON.stringify(site));
// Reset healthy warmup on restart, preserving the evidence for an open case.
if (!site.failed) site.samples = [];
save();
let checking = false;
async function sample() {
  if (checking) return;
  checking = true;
  const current = site.active;
  try {
    const [checkout, issuance, payment] = await Promise.all([
      ...steps.map((k) => probe(k, current.routes[k])),
      fetch(provider + "/health", {
        headers: { authorization: "Bearer " + process.env.KAVAL_LAB_TOKEN },
        signal: AbortSignal.timeout(1400),
      }).then(async (r) => {
        await r.text();
        return r.status;
      }),
    ]);
    if (current !== site.active) return;
    const point: Reading = {
      at: now(),
      version: current.version,
      checkout,
      issuance,
      payment,
    };
    site.samples.push(point);
    // Retain the pre-release window during long judging sessions.
    if (site.samples.length > 240) site.samples.splice(site.failed ? 32 : 0, 1);
  } catch {
    /* a missing poll is not a successful one */
  } finally {
    checking = false;
  }
}
setInterval(sample, 1000);
function healthy() {
  return healthyCount(site) >= 3;
}
const quoteById = (key: string) =>
  db.prepare("SELECT * FROM quotes WHERE id=?").get(key) as
    | { id: string; price: number; plan: string; policy: string | null }
    | undefined;
const pending = new Set<string>();
let changing = false;
async function buy(key: string) {
  const q = quoteById(key);
  check(q, "Quote expired. Choose a plan again.", 404);
  if (q.policy) return q;
  check(
    !pending.has(key) && !changing,
    "A request is in progress. Retry in a moment.",
  );
  pending.add(key);
  const current = site.active;
  try {
    const started = Date.now();
    const result = { checkout: 0, issuance: 0 };
    for (const k of steps) {
      result[k] = await probe(k, current.routes[k], key).catch(() => 503);
      if (result[k] !== 200) break;
    }
    const event: Purchase = {
      ref: id("REQ"),
      quote: key,
      price: q.price,
      at: now(),
      version: current.version,
      result,
      duration: Date.now() - started,
    };
    if (result.issuance === 200) {
      db.prepare(
        "UPDATE quotes SET policy=? WHERE id=? AND policy IS NULL",
      ).run(id("AT"), key);
      event.policy = quoteById(key)!.policy!;
    }
    site.attempts.push(event);
    save();
    return { ...q, policy: event.policy || null, ref: event.ref };
  } finally {
    pending.delete(key);
  }
}
async function action(req: Parameters<typeof read>[0]) {
  const body = await read(req);
  check(!changing && !pending.size, "Checkout or deployment in progress.");
  check(
    body.run === site.run && body.version === site.active.version,
    "Configuration changed. Reload the incident.",
  );
  changing = true;
  try {
    switch (body.op) {
      case "reset": {
        await verify({ ...firstRoutes() });
        site = fresh();
        break;
      }
      case "publish": {
        check(
          site.protected || (!site.failed && healthyCount(site) === 24),
          "Wait for 24 healthy samples or start a new run.",
        );
        check(
          ["payment", "policy", "both"].includes(body.profile),
          "Select a release",
        );
        const next = await publish(site.run, body.profile, site.protected);
        site.previous = site.active;
        site.samples = site.samples.slice(-24);
        site.active = site.failed = next;
        // A harmless storefront change follows the provider update.
        await new Promise((resolve) => setTimeout(resolve, 40));
        site.decoy = now();
        break;
      }
      case "restore": {
        check(
          site.previous &&
            site.active.version === site.failed?.version &&
            !site.repaired,
          "No matching active release",
        );
        const recent = site.samples.slice(-2);
        check(
          recent.length === 2 &&
            recent.every(
              (r) =>
                r.version === site.active.version &&
                r.payment === 200 &&
                Date.now() - Date.parse(r.at) < 3600 &&
                steps.every(
                  (k) =>
                    r[k] ===
                    (site.previous!.routes[k] === site.active.routes[k]
                      ? 200
                      : 404),
                ),
            ),
          "The failure has changed. Inspect live readings first.",
        );
        await verify(site.previous.routes);
        site.active = { ...site.previous, at: now() };
        site.repaired = true;
        break;
      }
      case "prepare": {
        check(
          site.failed &&
            site.repaired &&
            !site.protected &&
            site.attempts.some(
              (a) =>
                a.policy &&
                a.quote === site.attempts.find((x) => !x.policy)?.quote &&
                a.version === site.active.version &&
                a.at >= site.active.at,
            ),
          "Verify a purchase first.",
        );
        site.proof = candidate(site.run, site.failed, site.active);
        break;
      }
      case "activate": {
        check(
          site.proof &&
            site.failed &&
            site.repaired &&
            !site.protected &&
            body.review === site.proof.corrected.version,
          "No matching review",
        );
        verifyCandidate(site.run, site.proof, site.failed);
        await verify(site.proof.corrected.routes);
        site.active = { ...site.proof.corrected, at: now() };
        site.protected = true;
        break;
      }
      case "challenge": {
        check(
          site.protected && site.failed,
          "Activate the reviewed revision first",
        );
        const failure = await verify(site.failed.routes).then(
          () => null,
          (e: Error) => e.message,
        );
        check(
          failure && failure.includes("HTTP 404"),
          "Expected rejection not proven. Inspect the provider before retrying.",
        );
        site.blocked = failure;
        break;
      }
      default:
        throw new Failure("Unknown operation", 400);
    }
    save();
    return site;
  } finally {
    changing = false;
  }
}
function firstRoutes() {
  return site.previous?.routes ?? site.active.routes;
}
const files: Record<string, [string, string]> = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/site.css": ["site.css", "text/css"],
  "/site.js": ["site.js", "text/javascript"],
  "/coast.svg": ["coast.svg", "image/svg+xml"],
  "/geist.woff2": [
    join(
      process.cwd(),
      "node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2",
    ),
    "font/woff2",
  ],
};
listen(shop, async (req, res, path) => {
  if (req.method === "GET" && Object.hasOwn(files, path)) {
    const [file, mime] = files[path];
    res.setHeader("content-type", mime);
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; object-src 'none'; frame-ancestors 'none'",
    );
    res.end(readFileSync(path === "/geist.woff2" ? file : join(assets, file)));
    return;
  }
  if (path.startsWith("/internal/")) {
    internal(req);
    if (path === "/internal/state" && req.method === "GET") return site;
    if (path === "/internal/release" && req.method === "POST")
      return action(req);
    throw new Failure("Unknown operation", 404);
  }
  if (path === "/status")
    return {
      ready: healthy(),
      version: site.active.version,
      plans,
      support: site.decoy ? "Traveler support" : "Help center",
    };
  check(
    req.method === "POST" && req.headers["content-type"] === "application/json",
    "Invalid request",
    400,
  );
  const body = await read(req);
  if (path === "/quotes") {
    check(
      typeof body.plan === "string" && Object.hasOwn(plans, body.plan),
      "Unknown plan",
      400,
    );
    const key = randomUUID();
    db.prepare("INSERT INTO quotes(id,plan,price) VALUES(?,?,?)").run(
      key,
      body.plan,
      plans[body.plan as keyof typeof plans],
    );
    return quoteById(key);
  }
  check(typeof body.quote === "string", "Missing quote", 400);
  if (path === "/quote") return quoteById(body.quote) ?? null;
  if (path === "/purchase") {
    const result = await buy(body.quote);
    if (!result.policy) res.statusCode = 502;
    return result;
  }
  throw new Failure("Unknown path", 404);
});
