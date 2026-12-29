// What every Night Shift service shares: logs, traces, metrics and calls to other services.
// The names match what Kaval's live mode reads.

import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";

export const { ROLE, SHOP_TOKEN, RELEASE = "v1" } = process.env;
if (!SHOP_TOKEN || SHOP_TOKEN.length < 32) throw Error("SHOP_TOKEN needs 32 or more characters");

export const log = (level, msg, extra = {}) =>
  console.log(JSON.stringify({ ts: new Date().toISOString(), level, service: ROLE, msg, ...extra, trace_id: current.getStore()?.trace }));

// ---- traces: one span per request (and per database query), sent to Jaeger as OpenTelemetry

const TRACES = process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT;
export const current = new AsyncLocalStorage(); // the span this code is running inside
let spans = [];

/** Starts a span. Its parent comes from the caller's traceparent header, or from this request. */
export function span(name, kind, header) {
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
    const body = JSON.stringify({ resourceSpans: [{ resource, scopeSpans: [{ scope: { name: "nightshift" }, spans: batch }] }] });
    // Traces are a nice-to-have: if Jaeger is down they are dropped, and customers never notice.
    await fetch(TRACES, { method: "POST", headers: { "content-type": "application/json" }, body, signal: AbortSignal.timeout(2000) })
      .then((r) => r.arrayBuffer())
      .catch(() => {});
  }, 2000).unref();

export class Failure extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export function setting(name) {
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
export function record(status, ms) {
  // As in OpenTelemetry, a 4xx is the caller's mistake, so it is not this service's error.
  calls[status >= 500 ? "STATUS_CODE_ERROR" : "STATUS_CODE_UNSET"]++;
  BUCKETS.forEach((le, i) => ms <= le && buckets[i]++);
  total++;
  sum += ms;
}
export function metrics() {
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
export async function call(url, data, ms = 2500) {
  const here = current.getStore();
  let res;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + SHOP_TOKEN,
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
  // A refusal meant for the customer (seat taken, hold ended) passes through; the rest are faults.
  if ([403, 409, 410].includes(res.status) && body.answer) throw Object.assign(new Failure(res.status, body.error), { answer: true });
  if (!res.ok) {
    log("error", `POST ${url} returned HTTP ${res.status}`, { ref: data.ref });
    throw Object.assign(new Failure(502, "A service we depend on refused the request"), { lapsed: body.lapsed });
  }
  return body;
}
