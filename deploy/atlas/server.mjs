// Atlas, a fictional travel insurance company, as separate services for Kubernetes.
// One image; ROLE picks the service.
//
//   storefront -> pricing, quote, checkout, claims, policy
//   quote      -> pricing, database
//   pricing    -> risk
//   checkout   -> policy, customer, quote, payment, notification
//   payment    -> fraud
//   policy     -> documents, database
//   claims     -> policy, notification, database
//   traffic    -> storefront   (a pretend customer every second)
//
// Addresses come from environment variables, so a bad release is just a bad setting.
// Everything is fake: customers, cards, policies and claims.

import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { BASE, priceFor } from "./pricing.mjs";

const { ROLE, ATLAS_TOKEN, RELEASE = "v1" } = process.env;
const PORT = Number(process.env.PORT || 8080);
const SITE = process.env.SITE_DIR || "/app/site";
if (!ATLAS_TOKEN || ATLAS_TOKEN.length < 32) throw Error("ATLAS_TOKEN needs 32 or more characters");

const id = (prefix) => prefix + "-" + randomUUID().slice(0, 8).toUpperCase();
const log = (level, msg, extra = {}) =>
  console.log(JSON.stringify({ ts: new Date().toISOString(), level, service: ROLE, msg, ...extra, trace_id: current.getStore()?.trace }));

// ---- traces: one span per request (and per database query), sent to Jaeger as OpenTelemetry

const TRACES = process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT;
const current = new AsyncLocalStorage(); // the span this code is running inside
let spans = [];

/** Starts a span. Its parent comes from the caller's traceparent header, or from this request. */
function span(name, kind, header) {
  const from = String(header ?? "").match(/^00-([0-9a-f]{32})-([0-9a-f]{16})-/);
  const outer = current.getStore();
  const s = {
    trace: from?.[1] ?? outer?.trace ?? randomBytes(16).toString("hex"),
    id: randomBytes(8).toString("hex"),
    parent: from?.[2] ?? outer?.id,
  };
  const start = Date.now();
  const clock = performance.now();
  s.end = (failed, attributes) => {
    if (!TRACES || spans.length >= 1000) return;
    spans.push({
      traceId: s.trace,
      spanId: s.id,
      ...(s.parent ? { parentSpanId: s.parent } : {}),
      name,
      kind,
      startTimeUnixNano: `${start}000000`,
      endTimeUnixNano: `${Math.round(start + performance.now() - clock)}000000`,
      attributes: Object.entries(attributes)
        .filter(([, v]) => v !== undefined)
        .map(([key, v]) => ({ key, value: { stringValue: String(v) } })),
      status: failed ? { code: 2 } : {},
    });
  };
  return s;
}
if (TRACES)
  setInterval(async () => {
    if (!spans.length) return;
    const batch = spans;
    spans = [];
    const resource = { attributes: [{ key: "service.name", value: { stringValue: ROLE } }] };
    const body = JSON.stringify({ resourceSpans: [{ resource, scopeSpans: [{ scope: { name: "atlas" }, spans: batch }] }] });
    // Traces are a nice-to-have: if Jaeger is down they are dropped, and customers never notice.
    await fetch(TRACES, { method: "POST", headers: { "content-type": "application/json" }, body, signal: AbortSignal.timeout(2000) })
      .then((r) => r.arrayBuffer())
      .catch(() => {});
  }, 2000).unref();

class Failure extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
function setting(name) {
  const value = process.env[name];
  if (!value) throw Error(name + " is not set");
  return value;
}

// ---- metrics, using the names Kaval's live mode already reads

const BUCKETS = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000];
const calls = { STATUS_CODE_UNSET: 0, STATUS_CODE_ERROR: 0 };
const buckets = BUCKETS.map(() => 0);
let total = 0;
let sum = 0;
function record(status, ms) {
  // As in OpenTelemetry, a 4xx is the caller's mistake, so it is not this service's error.
  calls[status >= 500 ? "STATUS_CODE_ERROR" : "STATUS_CODE_UNSET"]++;
  BUCKETS.forEach((le, i) => ms <= le && buckets[i]++);
  total++;
  sum += ms;
}
function metrics() {
  const c = "traces_span_metrics_calls_total";
  const d = "traces_span_metrics_duration_milliseconds";
  const s = `service_name="${ROLE}"`;
  return [
    `# TYPE ${c} counter`,
    ...Object.entries(calls).map(([code, n]) => `${c}{${s},status_code="${code}"} ${n}`),
    `# TYPE ${d} histogram`,
    ...BUCKETS.map((le, i) => `${d}_bucket{${s},le="${le}"} ${buckets[i]}`),
    `${d}_bucket{${s},le="+Inf"} ${total}`,
    `${d}_sum{${s}} ${sum}`,
    `${d}_count{${s}} ${total}`,
    "",
  ].join("\n");
}

// ---- calling another service

// ms must be longer than the time the other service may spend on its own calls.
async function call(url, data, ms = 2500) {
  const here = current.getStore();
  let res;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + ATLAS_TOKEN,
        ...(here ? { traceparent: `00-${here.trace}-${here.id}-01` } : {}),
      },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(ms),
    });
  } catch (e) {
    log("error", `POST ${url} failed: ${e.cause?.code || e.name}`, { ref: data.ref });
    throw new Failure(502, "A service we depend on did not answer");
  }
  const body = await res.json().catch(() => ({}));
  // Not found on one of our own records is an answer for the customer. An unknown route is a fault.
  if (res.status === 404 && !String(body.error).startsWith("Unknown route")) throw new Failure(404, body.error);
  if (!res.ok) {
    log("error", `POST ${url} returned HTTP ${res.status}`, { ref: data.ref });
    throw new Failure(502, "A service we depend on refused the request");
  }
  return body;
}

// ---- storage: Postgres in the cluster, memory in the tests

let pool;
const tables = new Map();
function table(name) {
  if (!process.env.DB_HOST) {
    if (!tables.has(name)) tables.set(name, new Map());
    const rows = tables.get(name);
    return {
      get: async (key) => rows.get(key) ?? null,
      add: async (key, data) => rows.get(key) ?? (rows.set(key, data), data),
    };
  }
  const query = async (sql, values) => {
    const s = span("postgres " + sql.split(" ")[0] + " " + name, 3);
    let failed = true;
    try {
      if (!pool) {
        const { default: pg } = await import("pg");
        pool = new pg.Pool({
          host: process.env.DB_HOST,
          user: "atlas",
          database: "atlas",
          password: setting("DB_PASSWORD"),
          max: 5,
          connectionTimeoutMillis: 1000,
          query_timeout: 1000,
        });
        pool.on("error", (e) => log("error", "Database connection lost: " + e.message));
      }
      if (!tables.has(name)) {
        await pool.query(`CREATE TABLE IF NOT EXISTS ${name} (id text PRIMARY KEY, data jsonb NOT NULL)`);
        tables.set(name, true);
      }
      const { rows } = await pool.query(sql, values);
      failed = false;
      return rows[0]?.data ?? null;
    } catch (e) {
      log("error", `Database query on ${name} failed: ${e.code || e.message}`);
      throw new Failure(503, "The database did not answer");
    } finally {
      s.end(failed, { "db.system": "postgresql" });
    }
  };
  const get = (key) => query(`SELECT data FROM ${name} WHERE id = $1`, [key]);
  return {
    get,
    // The first write wins, so repeating a request can never create a second policy.
    add: async (key, data) =>
      (await query(`INSERT INTO ${name} VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING data`, [key, data])) ??
      (await get(key)),
  };
}

// ---- the services

const text = (value, name, max = 100) => {
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new Failure(400, "Check the " + name);
  return value.trim();
};
const pending = new Set();
let recent = []; // the last three purchase results
let plans; // last known prices, so the page still loads during a pricing fault
let plansAt = 0;

async function buy(quoteId) {
  const quote = await call(setting("QUOTE_URL") + "/v1/find", { quote: quoteId });
  if (!quote.id) throw new Failure(404, "Quote expired. Choose a plan again.");
  if (pending.has(quoteId)) throw new Failure(409, "A request is in progress. Retry in a moment.");
  pending.add(quoteId);
  const ref = id("REQ");
  try {
    const { policy } = await call(setting("CHECKOUT_URL"), { ref, quote: quoteId }, 15000);
    recent = [...recent, true].slice(-3);
    return { ...quote, policy, ref };
  } catch (e) {
    recent = [...recent, false].slice(-3);
    e.extra = { ...quote, policy: null, ref };
    throw e;
  } finally {
    pending.delete(quoteId);
  }
}

// A failed message must not undo a purchase or a claim. call() has already logged it.
const notify = (data) => call(setting("NOTIFICATION_URL"), data, 1000).catch(() => {});

// Each entry is "METHOD /path". "public" routes are for the browser; the rest need the token.
const services = {
  storefront: {
    public: {
      "GET /status": async () => {
        if (Date.now() - plansAt > 15000) {
          plansAt = Date.now();
          plans = await call(setting("PRICING_URL") + "/v1/plans", {}).catch((e) => {
            if (!plans) plansAt = 0;
            if (!plans) throw e;
            return plans;
          });
        }
        return { ready: recent.length === 3 && recent.every(Boolean), version: RELEASE, plans, support: "Help center" };
      },
      "POST /quotes": async ({ plan }) => {
        if (!Object.hasOwn(BASE, plan)) throw new Failure(400, "Unknown plan");
        return { ...(await call(setting("QUOTE_URL") + "/v1/create", { plan }, 9000)), policy: null };
      },
      "POST /quote": async ({ quote }) => {
        const key = text(quote, "quote");
        const found = await call(setting("QUOTE_URL") + "/v1/find", { quote: key });
        if (!found.id) return null;
        const { policy = null } = await call(setting("POLICY_URL") + "/v1/find", { quote: key });
        return { ...found, policy };
      },
      "POST /purchase": ({ quote }) => buy(text(quote, "quote")),
      "POST /claims": ({ policy, reason }) =>
        call(
          setting("CLAIMS_URL"),
          { ref: id("REQ"), policy: text(policy, "policy number"), reason: text(reason, "reason", 500) },
          7000,
        ),
    },
  },
  quote: {
    "POST /v1/create": async ({ plan }) => {
      const { price } = await call(setting("PRICING_URL") + "/v1/price", { plan }, 5000);
      const quote = { id: randomUUID(), plan, price };
      return table("quotes").add(quote.id, quote);
    },
    "POST /v1/find": async ({ quote }) => (await table("quotes").get(text(quote, "quote"))) ?? {},
  },
  pricing: {
    "POST /v1/plans": () => BASE,
    "POST /v1/price": async ({ plan }) => {
      if (!Object.hasOwn(BASE, plan)) throw new Failure(400, "Unknown plan");
      const { factor } = await call(setting("RISK_URL"), { destination: "IT", days: 7 });
      return { price: priceFor(plan, factor) };
    },
  },
  risk: { "POST /v1/score": ({ days }) => ({ factor: days > 30 ? 1.4 : 1 }) },
  checkout: {
    "POST /checkout": async ({ ref, quote }) => {
      // Already bought? Return the same policy instead of charging again.
      const prior = await call(setting("POLICY_URL") + "/v1/find", { ref, quote });
      if (prior.policy) return { policy: prior.policy };
      const { id: customer } = await call(setting("CUSTOMER_URL"), { ref });
      const { price, plan } = await call(setting("QUOTE_URL") + "/v1/find", { ref, quote });
      if (!price) throw new Failure(404, "Quote not found");
      await call(setting("PAYMENT_URL"), { ref, customer, price }, 4000);
      const { policy } = await call(setting("POLICY_URL") + "/v1/issue", { ref, quote, plan, customer }, 5000);
      await notify({ ref, customer, about: "policy " + policy });
      log("info", "Purchase complete", { ref, policy });
      return { policy };
    },
  },
  customer: { "POST /v1/profile": () => ({ id: "CUST-DEMO", name: "Riya Sen" }) },
  payment: {
    "POST /v1/authorize": async ({ ref, customer, price }) => {
      const { allow } = await call(setting("FRAUD_URL"), { ref, customer, price });
      if (!allow) throw new Failure(402, "Card declined");
      return { authorised: true };
    },
  },
  fraud: { "POST /v1/check": ({ price }) => ({ allow: price > 0 && price < 100000 }) },
  policy: {
    "POST /v1/issue": async ({ ref, quote, plan, customer }) => {
      const policy = id("AT");
      const { document } = await call(setting("DOCUMENTS_URL"), { ref, policy, plan });
      const saved = await table("policies").add(text(quote, "quote"), { policy, plan, customer, document });
      await table("policy_numbers").add(saved.policy, { quote });
      return { policy: saved.policy };
    },
    "POST /v1/find": async ({ quote }) => (await table("policies").get(text(quote, "quote"))) ?? {},
    "POST /v1/check": async ({ policy }) => ({ valid: !!(await table("policy_numbers").get(text(policy, "policy number"))) }),
  },
  documents: {
    "POST /v1/render": ({ policy, plan }) => ({ document: `Atlas ${plan} test policy ${policy}. Not real cover.` }),
  },
  claims: {
    "POST /v1/claims": async ({ ref, policy, reason }) => {
      const { valid } = await call(setting("POLICY_URL") + "/v1/check", { ref, policy });
      if (!valid) throw new Failure(404, "We could not find that policy number.");
      const claim = await table("claims").add(ref, { claim: id("CL"), policy, reason, status: "Received" });
      await notify({ ref, about: "claim " + claim.claim });
      return claim;
    },
  },
  notification: {
    "POST /v1/send": ({ ref, about }) => {
      log("info", "Test message sent about " + about, { ref });
      return { sent: true };
    },
  },
  traffic: {},
};
if (!Object.hasOwn(services, ROLE)) throw Error("ROLE must be one of " + Object.keys(services).join(", "));

const files = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/site.css": ["site.css", "text/css"],
  "/site.js": ["site.js", "text/javascript"],
  "/coast.svg": ["coast.svg", "image/svg+xml"],
  "/geist.woff2": ["geist.woff2", "font/woff2"],
};

async function read(req) {
  if (!String(req.headers["content-type"]).startsWith("application/json"))
    throw new Failure(400, "Invalid request");
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 16384) throw new Failure(413, "Body too large");
  }
  try {
    return Object(JSON.parse(raw || "{}"));
  } catch {
    throw new Failure(400, "Invalid request");
  }
}

const server = createServer(async (req, res) => {
  const { pathname: path } = new URL(req.url, "http://atlas");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "no-store");
  if (path === "/health") return res.end("ok");
  if (path === "/metrics") {
    // Prometheus 3 refuses a page that does not name its format.
    res.setHeader("Content-Type", "text/plain; version=0.0.4; charset=utf-8");
    return res.end(metrics());
  }
  if (ROLE === "storefront" && req.method === "GET" && Object.hasOwn(files, path)) {
    const [file, mime] = files[path];
    res.setHeader("Content-Type", mime);
    res.setHeader("Content-Security-Policy", "default-src 'self'; object-src 'none'; frame-ancestors 'none'");
    try {
      return res.end(readFileSync(SITE + "/" + file));
    } catch {
      res.statusCode = 404;
      return res.end();
    }
  }

  // The page polls /status constantly; counting or tracing it would hide failed purchases.
  const quiet = path === "/status";
  const started = performance.now();
  const key = req.method + " " + path;
  const s = quiet ? null : span(key, 2, req.headers.traceparent);
  const handle = async () => {
    let body = {};
    try {
      const open = services[ROLE].public ?? {};
      const isPublic = Object.hasOwn(open, key);
      if (!isPublic && req.headers.authorization !== "Bearer " + ATLAS_TOKEN) throw new Failure(403, "Private service");
      const run = isPublic ? open[key] : Object.hasOwn(services[ROLE], key) ? services[ROLE][key] : null;
      if (typeof run !== "function") throw new Failure(404, "Unknown route " + key);
      if (req.method === "POST") body = await read(req);
      const out = await run(body);
      s?.end(false, { "http.response.status_code": 200, "atlas.ref": out?.ref ?? body.ref });
      return out;
    } catch (e) {
      res.statusCode = e.status ?? 500;
      if (e.status === undefined) log("error", `${key} crashed: ${String(e.stack).split("\n").slice(0, 2).join(" ").replace(/\s+/g, " ")}`);
      else if (e.status < 500) log("warn", `${key} answered HTTP ${e.status}: ${e.message}`);
      s?.end(res.statusCode >= 500, { "http.response.status_code": res.statusCode, "atlas.ref": e.extra?.ref ?? body.ref, "error.message": e.message });
      return { ...e.extra, error: e.status ? e.message : "Service unavailable" };
    }
  };
  const out = await (s ? current.run(s, handle) : handle());
  if (!quiet) record(res.statusCode, performance.now() - started);
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(out));
});
server.listen(PORT, () => log("info", `${ROLE} ${RELEASE} listening on ${PORT}`));

if (ROLE === "traffic") {
  const shop = setting("STOREFRONT_URL");
  let turn = 0;
  let round = 0;
  let busy = false;
  setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      const plan = Object.keys(BASE)[round++ % 3];
      const { id: quote } = await call(shop + "/quotes", { plan }, 10000);
      const { policy } = await call(shop + "/purchase", { quote }, 20000);
      if (++turn % 5 === 0) await call(shop + "/claims", { policy, reason: "Lost bag (test)" }, 8000);
    } catch {
      /* call() already logged it; try again next second */
    } finally {
      busy = false;
    }
  }, 1000);
}

// Kubernetes sends SIGTERM first. Finish open requests, then leave.
process.on("SIGTERM", () => {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 4000).unref();
});
