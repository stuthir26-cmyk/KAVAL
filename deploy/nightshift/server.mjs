// Night Shift, a fictional ticket seller, as separate services for Kubernetes.
// One image; ROLE picks the service. The website is Sharath's (lab/ticketing/site), unchanged.
//
//   boxoffice -> seats, booking
//   booking   -> seats, payment, tickets
//   seats     -> database
//   tickets   -> database
//   traffic   -> boxoffice   (pretend customers at a rehearsal event, never taking real seats)
//
// Everything is fake: customers, cards and tickets.

import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { holdUntil } from "./holds.mjs";
import { call, current, Failure, log, metrics, record, RELEASE, ROLE, setting, SHOP_TOKEN, span } from "./service.mjs";
import { store } from "./store.mjs";

const PORT = Number(process.env.PORT || 8080);
const SITE = process.env.SITE_DIR || "/app/site";
const RUN = "NIGHT-SHIFT";
const PROMISE_MS = 60000; // customers are promised at least a minute to pay
const SEATS = [..."ABCDE"].flatMap((row) => Array.from({ length: 12 }, (_, i) => row + (i + 1)));
const id = (prefix) => prefix + "-" + randomUUID().slice(0, 8).toUpperCase();

/** A "no" that is meant for the customer, not a fault in a service. */
const answer = (status, message) => Object.assign(new Failure(status, message), { answer: true });
const text = (value, name) => {
  if (typeof value !== "string" || !/^[\w-]{1,60}$/.test(value)) throw new Failure(400, "Check the " + name);
  return value;
};

const services = {
  boxoffice: {
    public: {
      "GET /api/seats": async () => {
        const { version, seconds, ...map } = await call(setting("SEATS_URL") + "/v1/map", {});
        return { run: RUN, event: "after-hours", ...map, active: { version, seconds, label: "Main entrance" } };
      },
      "POST /api/hold": async ({ key, seat, rehearsal }) => ({
        ...(await call(setting("SEATS_URL") + "/v1/hold", { shopper: text(key, "booking key"), seat: text(seat, "seat"), rehearsal: rehearsal === true })),
        now: Date.now(),
      }),
      "POST /api/relinquish": ({ key, hold }) =>
        call(setting("SEATS_URL") + "/v1/release", { shopper: text(key, "booking key"), hold: text(hold, "hold") }),
      "POST /api/confirm": async ({ key, hold }) => {
        const ref = id("REQ");
        try {
          return { ...(await call(setting("BOOKING_URL"), { ref, shopper: text(key, "booking key"), hold: text(hold, "hold") }, 9000)), outcome: "confirmed" };
        } catch (e) {
          // The page shows a lapsed hold as "expired, retry". It is still our fault, so it counts as an error.
          if (e.lapsed) return { ...e.lapsed, ref, at: Date.now(), outcome: "expired", fault: "The seat hold ended too early" };
          if (e.status >= 500) throw Object.assign(new Failure(502, `We could not confirm your booking. No charge was made. Reference ${ref}`), { ref });
          throw e;
        }
      },
    },
  },
  seats: {
    "POST /v1/map": async () => {
      const now = Date.now();
      return { ...(await store.map(now)), now, version: RELEASE, seconds: (holdUntil("C1", now) - now) / 1000 };
    },
    "POST /v1/hold": async ({ shopper, seat, rehearsal }) => {
      if (!SEATS.includes(seat)) throw new Failure(400, "Choose a seat.");
      const now = Date.now();
      const mine = await store.heldBy(shopper, now);
      if (mine && mine.seat !== seat) throw answer(409, "You already hold another seat.");
      const hold = id("HOLD");
      const row =
        mine ??
        (await store.hold({ place: rehearsal ? hold : seat, seat, hold, shopper, booking: id("BK"), created: now, expires: holdUntil(seat, now) }, now));
      if (!row) throw answer(409, "Seat unavailable. Choose another seat.");
      return { ...row, seconds: (row.expires - row.created) / 1000, version: RELEASE };
    },
    "POST /v1/release": async ({ shopper, hold }) => {
      if (!(await store.release(hold, shopper))) throw answer(403, "This hold does not belong to this session.");
      return { released: true };
    },
    "POST /v1/check": async ({ ref, shopper, hold }) => {
      const h = await store.find(hold);
      if (!h || h.shopper !== shopper) throw answer(410, "Your hold ended and the seat is open to others. Choose a seat again.");
      const lasted = h.expires - h.created;
      if (Date.now() < h.expires || h.sold) return h;
      if (lasted >= PROMISE_MS) throw answer(410, "Your hold ended before checkout. No charge was made. Choose a seat again.");
      log("error", `Hold ${h.hold} on seat ${h.seat} ended ${lasted / 1000} s after it started; customers are promised at least ${PROMISE_MS / 1000} s`, { ref });
      throw Object.assign(new Failure(500, "The seat hold ended too early"), { lapsed: { seat: h.seat, booking: h.booking, version: RELEASE } });
    },
    "POST /v1/sell": async ({ hold, ticket }) => {
      if (!(await store.sell(hold, ticket))) throw answer(410, "Your hold ended and the seat is open to others. Choose a seat again.");
      return { sold: true };
    },
  },
  booking: {
    "POST /v1/confirm": async ({ ref, shopper, hold }) => {
      const h = await call(setting("SEATS_URL") + "/v1/check", { ref, shopper, hold });
      if (!h.sold) {
        await call(setting("PAYMENT_URL"), { ref, booking: h.booking, price: 1250 }, 4000);
        h.sold = id("NS");
        await call(setting("SEATS_URL") + "/v1/sell", { ref, hold, ticket: h.sold });
      }
      // The first write wins, so confirming twice returns the same ticket.
      const { ticket, at } = await call(setting("TICKETS_URL"), { ref, hold, ticket: h.sold, seat: h.seat, booking: h.booking }, 4000);
      log("info", "Booking confirmed", { ref });
      return { ref, ticket, at, seat: h.seat, booking: h.booking };
    },
  },
  payment: {
    "POST /v1/charge": ({ price }) => {
      if (!(price > 0 && price < 100000)) throw answer(409, "Card declined");
      return { charged: true };
    },
  },
  tickets: {
    "POST /v1/issue": ({ hold, ticket, seat, booking }) => store.issue(hold, { ticket, seat, booking, at: Date.now() }),
  },
  traffic: {},
};
if (!Object.hasOwn(services, ROLE)) throw Error("ROLE must be one of " + Object.keys(services).join(", "));

const files = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/style.css": ["style.css", "text/css"],
  "/app.js": ["app.js", "text/javascript"],
  "/geist.woff2": ["geist.woff2", "font/woff2"],
};

async function read(req) {
  if (!String(req.headers["content-type"]).startsWith("application/json")) throw new Failure(400, "Invalid request");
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
  const { pathname: path } = new URL(req.url, "http://nightshift");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "no-store");
  if (path === "/health") return res.end("ok");
  if (path === "/metrics") {
    res.setHeader("Content-Type", "text/plain; version=0.0.4; charset=utf-8");
    return res.end(metrics());
  }
  if (ROLE === "boxoffice" && req.method === "GET" && Object.hasOwn(files, path)) {
    const [file, mime] = files[path];
    res.setHeader("Content-Type", mime);
    res.setHeader("Content-Security-Policy", "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'");
    try {
      return res.end(readFileSync(SITE + "/" + file));
    } catch {
      res.statusCode = 404;
      return res.end();
    }
  }

  // The page polls the seat map constantly; counting or tracing it would hide failed bookings.
  const quiet = path === "/api/seats" || path === "/v1/map";
  const started = performance.now();
  const key = req.method + " " + path;
  const s = quiet ? null : span(key, 2, req.headers.traceparent);
  let fault = false;
  const handle = async () => {
    let body = {};
    try {
      const open = services[ROLE].public ?? {};
      const isPublic = Object.hasOwn(open, key);
      if (!isPublic && req.headers.authorization !== "Bearer " + SHOP_TOKEN) throw new Failure(403, "Private service");
      const run = isPublic ? open[key] : Object.hasOwn(services[ROLE], key) ? services[ROLE][key] : null;
      if (typeof run !== "function") throw new Failure(404, "Unknown route " + key);
      if (req.method === "POST") body = await read(req);
      const { fault: why, ...out } = await run(body);
      fault = !!why;
      s?.end(fault, { "http.response.status_code": 200, "shop.ref": out.ref ?? body.ref, "error.message": why });
      return out;
    } catch (e) {
      res.statusCode = e.status ?? 500;
      fault = res.statusCode >= 500;
      if (e.status === undefined) log("error", `${key} crashed: ${String(e.stack).split("\n").slice(0, 2).join(" ").replace(/\s+/g, " ")}`);
      else if (e.status < 500) log("warn", `${key} answered HTTP ${e.status}: ${e.message}`);
      s?.end(fault, { "http.response.status_code": res.statusCode, "shop.ref": e.ref ?? body.ref, "error.message": e.message });
      return { error: e.status ? e.message : "Service unavailable", answer: e.answer, lapsed: e.lapsed };
    }
  };
  const out = await (s ? current.run(s, handle) : handle());
  if (!quiet) record(fault ? 500 : 200, performance.now() - started);
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(out));
});
server.listen(PORT, () => log("info", `${ROLE} ${RELEASE} listening on ${PORT}`));

if (ROLE === "traffic") {
  const shop = setting("BOXOFFICE_URL");
  let turn = 0;
  let open = 0;
  setInterval(async () => {
    if (open >= 6) return;
    open++;
    try {
      const key = randomUUID();
      const { hold } = await call(shop + "/api/hold", { key, seat: SEATS[(turn++ * 7) % SEATS.length], rehearsal: true }, 4000);
      await new Promise((r) => setTimeout(r, 1500)); // typing card details
      await call(shop + "/api/confirm", { key, hold }, 12000);
    } catch {
      /* call() already logged it; the next customer tries again */
    } finally {
      open--;
    }
  }, 1000);
}

// Kubernetes sends SIGTERM first. Finish open requests, then leave.
process.on("SIGTERM", () => {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 4000).unref();
});
