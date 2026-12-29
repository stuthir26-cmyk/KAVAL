/*
 * Live-mode tests: one per problem in the finale plan, plus the change watcher, the fix
 * it proposes, and the safety rules around applying it. No cluster needed: a small mock
 * Prometheus/OpenSearch/Jaeger server stands in for the shop's monitoring.
 * Run: npm run test:live
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { ATLAS_CALLS, NIGHTSHIFT_CALLS, collectLiveTelemetry, OTEL_SERVICES, parsePodLog, parseOpenSearchHit, promBatchQueries, splitByService, matchService, jaegerSpans } from "../src/lib/sources/live";
import { serviceOfObject } from "../src/lib/live/k8s";
import { diffSnaps, podEvents, snapOf, type DeploySnap } from "../src/lib/live/watcher";
import { investigate } from "../src/lib/investigate";
import { checkPolicy, proposeAction } from "../src/lib/actions";
import { analyse, rankSuspects } from "../src/lib/analysis";
import { markSettled, reversibleChange } from "../src/lib/changes";
import { Ledger } from "../src/lib/ledger";
import { runTest, safePattern } from "../src/lib/tools";
import { rejectCode, releaseOf, testsFailed, testsPassed } from "../src/lib/live/codefix";
import type { ChangeRecord, ProposedAction, Telemetry } from "../src/lib/types";

const SERVICES = [...OTEL_SERVICES];
const STEP = 15;
const POINTS = 40;
const FAULT = 30; // the fault starts at step 30 (7.5 minutes in), after the 6-minute baseline

type Val = (svc: string, i: number) => number | null;
interface Shape {
  error: Val;
  available?: Val;
  p95?: Val;
}

let failed = 0;
async function run(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    console.log(`PASS  ${name}`);
  } catch (e) {
    failed++;
    console.error(`FAIL  ${name}\n`, e);
  }
}

/** A mock monitoring stack. Counts Prometheus requests so problem 8 can be checked. */
async function mockStack(shape: Shape, endMs: number) {
  const startMs = endMs - POINTS * STEP * 1000;
  const at = (i: number) => (startMs + i * STEP * 1000) / 1000;
  let promCalls = 0;
  const series = (label: string, f: Val) =>
    SERVICES.map((svc) => ({
      metric: { [label]: svc },
      values: Array.from({ length: POINTS }, (_, i) => [at(i), f(svc, i)] as [number, number | null])
        .filter(([, v]) => v !== null)
        .map(([t, v]) => [t, String(v)]),
    })).filter((s) => s.values.length);
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    res.setHeader("content-type", "application/json");
    if (url.pathname === "/api/v1/query_range") {
      promCalls++;
      const q = url.searchParams.get("query") ?? "";
      const label = q.match(/by \(([a-z_]+)/)?.[1] ?? "service_name";
      let result: unknown[] = [];
      if (q.includes("STATUS_CODE_ERROR")) result = series(label, shape.error);
      else if (q.includes("histogram_quantile")) result = series(label, shape.p95 ?? ((s, i) => (shape.error(s, i) === null ? null : 20)));
      else if (q.includes("k8s_deployment_available") && shape.available) result = series(label, shape.available);
      res.end(JSON.stringify({ data: { result } }));
      return;
    }
    if (url.pathname.endsWith("/_search")) {
      // The shop's real field names (problem 4).
      res.end(
        JSON.stringify({
          hits: {
            hits: [
              { _source: { "@timestamp": new Date((at(FAULT + 1) + 2) * 1000).toISOString(), body: "failed to charge card: could not connect to payment: connection refused", severity: { text: "Error" }, resource: { "service.name": "checkout" }, traceId: "abcdef0123456789abcdef0123456789" } },
            ],
          },
        }),
      );
      return;
    }
    if (url.pathname === "/api/traces") {
      const svc = url.searchParams.get("service");
      if (svc !== "checkout") return void res.end(JSON.stringify({ data: [] }));
      const t0 = (at(FAULT + 1) + 3) * 1e6;
      res.end(
        JSON.stringify({
          data: [
            {
              traceID: "abcdef0123456789abcdef0123456789",
              processes: { p1: { serviceName: "checkout" } },
              spans: [
                { spanID: "s1", operationName: "oteldemo.CheckoutService/PlaceOrder", startTime: t0, duration: 9000, references: [], processID: "p1", tags: [{ key: "otel.status_code", value: "ERROR" }] },
                { spanID: "s2", operationName: "oteldemo.PaymentService/Charge", startTime: t0 + 1000, duration: 5000, references: [{ refType: "CHILD_OF", spanID: "s1" }], processID: "p1", tags: [{ key: "otel.status_code", value: "ERROR" }] },
              ],
            },
          ],
        }),
      );
      return;
    }
    res.statusCode = 404;
    res.end("{}");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  return { url: `http://127.0.0.1:${port}`, close: () => server.close(), calls: () => promCalls };
}

async function liveWindow(shape: Shape): Promise<{ t: Telemetry; calls: number }> {
  const endMs = Math.floor(Date.now() / 15000) * 15000;
  const m = await mockStack(shape, endMs);
  try {
    const t = await collectLiveTelemetry({ endMs, stack: "otel", promUrl: m.url, opensearchUrl: m.url, jaegerUrl: m.url, includeK8sEvents: false });
    return { t, calls: m.calls() };
  } finally {
    m.close();
  }
}

const healthy = (svc: string, i: number) => (svc === "kafka" ? null : 0.001 * (i % 3)); // small noise, as in a real shop

(async () => {
  // Payment switched off (drill L2): payment sends no data at all; checkout and frontend fail.
  const paymentOff: Shape = {
    error: (svc, i) => (svc === "payment" ? (i >= FAULT ? null : 0) : svc === "checkout" && i >= FAULT + 1 ? 0.6 : svc === "frontend" && i >= FAULT + 2 ? 0.3 : healthy(svc, i)),
    available: (svc, i) => (svc === "payment" && i >= FAULT ? 0 : 1),
  };
  // Wrong payment address on checkout (drill L1): payment is fine but gets no traffic.
  const wrongAddress: Shape = {
    error: (svc, i) => (svc === "payment" ? (i >= FAULT ? null : 0) : svc === "checkout" && i >= FAULT ? 0.6 : svc === "frontend" && i >= FAULT + 1 ? 0.3 : healthy(svc, i)),
    available: () => 1,
  };

  await run("Problem 1: a healthy service with no error series counts as 0% errors, not missing", async () => {
    const q = promBatchQueries("otel", "otel-demo").error_rate[0];
    assert.match(q, /or \(sum by \(service_name\).*\* 0\)/, "error query must fall back to 0 for services with traffic");
    // Mock Prometheus returns only zeros for healthy services; they must still have data.
    const { t } = await liveWindow(paymentOff);
    assert.ok(t.metrics["currency"]?.error_rate?.every((v) => v !== null), "currency should have a full error series");
    const a = analyse(t);
    assert.ok(!(a.onsets["currency"] ?? []).length, "healthy currency must have no onset");
  });

  await run("Problem 3: with payment switched off, Kaval names payment (no copies running), not checkout", async () => {
    const { t } = await liveWindow(paymentOff);
    const v = await investigate(t, { useGemini: false });
    assert.equal(v.top?.service, "payment", `got ${v.top?.service}`);
    assert.ok(v.evidence.some((e) => /no copies running/.test(e.text)), "expected the no-copies evidence");
  });

  await run("Problem 3, watcher started mid-window: copies known only from minute 7 still count", async () => {
    const late: Shape = { ...paymentOff, available: (svc, i) => (i < FAULT - 2 ? null : svc === "payment" && i >= FAULT ? 0 : 1) };
    const { t } = await liveWindow(late);
    const v = await investigate(t, { useGemini: false });
    assert.equal(v.top?.service, "payment", `got ${v.top?.service}`);
  });

  await run("Traffic drop is not a signal: wrong address on checkout blames checkout, not payment", async () => {
    const { t } = await liveWindow(wrongAddress);
    const a = analyse(t);
    assert.ok(!(a.onsets["payment"] ?? []).some((o) => o.metric === "absent"), "payment must not get an 'absent' onset when its copies are running");
    const v = await investigate(t, { useGemini: false });
    assert.equal(v.top?.service, "checkout", `got ${v.top?.service}`);
  });

  await run("Problem 4: log lines in the shop's OpenSearch field names are read, with trace id", async () => {
    const line = parseOpenSearchHit({ "@timestamp": "2026-12-27T10:00:00Z", body: "payment failed", severity: { text: "Error" }, resource: { "service.name": "checkout" }, traceId: "ABCDEF0123456789ABCDEF0123456789" }, SERVICES, "2026-12-27T09:00:00Z");
    assert.deepEqual(line, { ts: "2026-12-27T10:00:00.000Z", service: "checkout", level: "ERROR", msg: "payment failed", trace_id: "abcdef0123456789abcdef0123456789" });
    const flat = parseOpenSearchHit({ "@timestamp": "2026-12-27T10:00:00Z", Body: "slow", SeverityText: "WARN", Resource: { "service.name": "cart" } }, SERVICES, "x");
    assert.equal(flat?.service, "cart");
    assert.equal(flat?.level, "WARN");
    const nested = parseOpenSearchHit({ time: "2026-12-27T10:00:00Z", body: "x", resource: { service: { name: "ad" } } }, SERVICES, "x");
    assert.equal(nested?.service, "ad");
    const { t } = await liveWindow(paymentOff);
    assert.ok(t.logs.some((l) => l.service === "checkout" && l.level === "ERROR"), "the mock log line must be collected");
  });

  await run("Problem 5: restarts, CPU, memory and copies use the names this shop exports", () => {
    const q = promBatchQueries("otel", "otel-demo");
    assert.ok(q.mem_mb.some((x) => x.includes("container_memory_working_set_bytes") && x.includes("k8s_container_name")));
    assert.ok(q.restarts.some((x) => x.includes("k8s_container_restarts")));
    assert.ok(q.available.some((x) => x.includes("k8s_deployment_available")));
    const m = splitByService([{ metric: { k8s_container_name: "cart" }, values: [[1, "64"]] }, { metric: { k8s_container_name: "otel-collector" }, values: [[1, "1"]] }], SERVICES);
    assert.deepEqual([...m.keys()], ["cart"]);
  });

  await run("Atlas and Night Shift: Kaval's service map matches the addresses in the manifests", async () => {
    for (const [files, expected] of [[["atlas/services", "atlas/payment"], ATLAS_CALLS], [["nightshift/services"], NIGHTSHIFT_CALLS]] as const) {
      const yaml = files.map((f) => readFileSync(`deploy/${f}.yaml`, "utf8")).join("\n---\n");
      const calls: Record<string, string[]> = { database: [] };
      for (const doc of yaml.split("\n---\n").filter((d) => d.includes("kind: Deployment"))) {
        const name = doc.match(/\n {2}name: (\S+)/)![1];
        if (name !== "traffic") calls[name] = [...doc.matchAll(/_URL, value: "http:\/\/([a-z]+):/g)].map((m) => m[1]).concat(doc.includes("DB_HOST") ? ["database"] : []);
      }
      const sorted = (g: Record<string, string[]>) => Object.fromEntries(Object.keys(g).sort().map((k) => [k, [...g[k]].sort()]));
      assert.deepEqual(sorted(calls), sorted(expected));
    }
  });

  await run("Back-to-back outages: an earlier outage in the window neither hides nor replaces the new one", async () => {
    const window = (checkout: number[]): Telemetry => ({
      start: "2026-12-28T20:45:00.000Z",
      step_s: 15,
      points: 40,
      services: ["storefront", "checkout", "payment"],
      topology: { storefront: ["checkout"], checkout: ["payment"], payment: [] },
      metrics: { storefront: { error_rate: checkout.map((v) => v / 2) }, checkout: { error_rate: checkout }, payment: { error_rate: checkout.map(() => 0) } },
      logs: [], spans: [], events: [], changes: [], alerts: [], missing: [],
    });
    const fill = (n: number, v: number) => Array<number>(n).fill(v);
    // The real series from the first Atlas run: 14 of the 24 "normal" readings were an outage.
    const inBaseline = [0, 0, 0.31, 0.61, 0.9, ...fill(7, 1), 0.94, 0.66, 0.38, 0.1, ...fill(19, 0), 0.07, 0.35, 0.63, 0.91, 1];
    const a = analyse(window(inBaseline));
    assert.ok(a.primaryOnset.checkout!.index >= 35 && a.primaryOnset.checkout!.before < 0.05);
    assert.equal(rankSuspects(window(inBaseline), a)[0].service, "checkout");
    // The earlier outage ended after the baseline: the onset must be the new one.
    const afterBaseline = [...fill(20, 0), ...fill(8, 1), ...fill(7, 0), ...fill(5, 1)];
    assert.equal(analyse(window(afterBaseline)).primaryOnset.checkout!.index, 35);
    // The real series when checkout was broken again one minute after it was fixed.
    const oneMinuteLater = [...fill(17, 0), 0.143, 0.4186, 0.704, ...fill(11, 1), 0.9301, 0.6624, 0.3852, 0.098, 0.0945, 0.385, 0.6866, 1, 1];
    assert.equal(analyse(window(oneMinuteLater)).primaryOnset.checkout!.index, 36);
  });

  await run("Breaking the same setting again after Kaval's own fix still offers the undo", async () => {
    const url = (v: string) => `PAYMENT_URL=http://payment:8080/${v}/authorize`;
    const set = (ts: string, from: string, to: string, rev: number, by_kaval?: true): ChangeRecord => ({ ts, service: "checkout", kind: "config", detail: `env ${url(to)}`, previous: url(from), from_revision: rev, to_revision: rev + 1, ...(by_kaval ? { by_kaval } : {}) });
    const all = [set("2026-12-28T20:57:46Z", "v1", "v2", 10), set("2026-12-28T20:59:36Z", "v2", "v1", 11, true), set("2026-12-28T21:14:12Z", "v1", "v2", 12)];
    // As in live collection: mark with the full list, then hide Kaval's own fix.
    const seen = markSettled(all).filter((c) => !c.by_kaval);
    assert.equal(reversibleChange(seen, "checkout", Date.parse("2026-12-28T21:14:16Z"))?.from_revision, 12);
    // The evidence cites the change in effect, not the one Kaval already reversed.
    const t = { start: "2026-12-28T21:05:00Z", step_s: 15, points: 40, services: ["checkout"], topology: { checkout: [] }, metrics: {}, logs: [], spans: [], events: [], alerts: [], missing: [], changes: seen } as Telemetry;
    const ledger = new Ledger();
    assert.match(runTest({ tool: "recent_change", args: { service: "checkout" }, claim: "" }, t, analyse(t), ledger).finding, /at 21:14:12/);
    assert.match(ledger.items[0].text, /20:57:46.*already reversed/);
    // Right after Kaval's fix nothing is left to undo.
    assert.equal(reversibleChange(markSettled(all.slice(0, 2)).filter((c) => !c.by_kaval), "checkout", Date.parse("2026-12-28T20:59:40Z")), undefined);
  });

  await run("Repeat: the same bad release after Gemini's patch went live is still offered for undo", async () => {
    // Real Night Shift history. Kaval's own undo and patch are hidden from the evidence, which left a gap.
    const image = (ts: string, from: string, to: string, rev: number, by_kaval = false) => ({ ts, service: "seats", kind: "deploy" as const, detail: `image nightshift:${to}`, previous: `image nightshift:${from}`, from_revision: rev - 1, to_revision: rev, ...(by_kaval ? { by_kaval } : {}) });
    const all = [image("2026-12-29T04:09:01Z", "v1", "frontrow", 13), image("2026-12-29T04:11:26Z", "frontrow", "v1", 14, true), image("2026-12-29T04:13:40Z", "v1", "fix", 15, true), image("2026-12-29T04:27:07Z", "fix", "frontrow", 16)];
    const shown = markSettled(all).filter((c) => !c.by_kaval);
    assert.equal(reversibleChange(shown, "seats", Date.parse("2026-12-29T04:27:13Z"), true)?.from_revision, 15);
    // Older history can be gone, so that the list starts with Kaval's undo (real Atlas case, 34 minutes apart).
    const late = markSettled([all[1], image("2026-12-29T04:37:16Z", "v1", "frontrow", 15)]).filter((c) => !c.by_kaval);
    assert.equal(reversibleChange(late, "seats", Date.parse("2026-12-29T04:37:22Z"), true)?.from_revision, 14);
  });

  await run("Blips: a short disturbance that already ended does not hide the outage that is still going on", async () => {
    // Seen on the demo laptop: it paused for a few seconds, and 30 s later checkout really broke.
    const slow = [...Array(26).fill(5), 26, 26, 26, 26, ...Array(10).fill(5)];
    const failing = [...Array(35).fill(0), 0.3, 0.6, 1, 1, 1];
    const make = (checkout: number[]): Telemetry => ({
      start: "2026-12-28T21:40:00.000Z", step_s: 5, points: 40, services: ["checkout", "payment"], topology: { checkout: ["payment"], payment: [] },
      metrics: { checkout: { error_rate: checkout }, payment: { error_rate: Array(40).fill(0), p95_ms: slow } },
      logs: [], spans: [], events: [], changes: [], alerts: [], missing: [],
    });
    assert.equal(analyse(make(failing)).firstOnset.payment, null, "the ended blip is ignored");
    assert.equal(rankSuspects(make(failing), analyse(make(failing)))[0].service, "checkout");
    assert.equal(analyse(make(Array(40).fill(0))).firstOnset.payment?.metric, "p95_ms", "with nothing else wrong, the blip is still reported");
  });

  await run("Near-ties: traces decide when a victim's metrics cross the limit one reading before the cause", async () => {
    // Seen on Night Shift: all of booking's requests fail, but only half of seats', so booking looked first.
    const rates = { booking: [0.2, 0.49, 0.76, 1], seats: [0.004, 0.2, 0.35, 0.49] };
    const start = Date.parse("2026-12-29T01:20:20Z");
    const at = (i: number) => new Date(start + i * 15000).toISOString();
    const make = (childFails: boolean): Telemetry => ({
      start: at(0), step_s: 15, points: 40, services: ["booking", "seats"], topology: { booking: ["seats"], seats: [] },
      metrics: Object.fromEntries(Object.entries(rates).map(([s, tail]) => [s, { error_rate: [...Array(36).fill(0), ...tail] }])),
      logs: [], events: [], changes: [], alerts: [], missing: [],
      spans: [37, 38].flatMap((i) => [
        { trace_id: "t" + i, span_id: "b" + i, service: "booking", op: "confirm", ts: at(i), duration_ms: 3, status: "ERROR" as const },
        { trace_id: "t" + i, span_id: "s" + i, parent: "b" + i, service: "seats", op: "check", ts: at(i), duration_ms: 1, status: childFails ? ("ERROR" as const) : ("OK" as const) },
      ]),
    });
    const first = (t: Telemetry, service: string) => runTest({ tool: "onset_order", args: { service }, claim: "" }, t, analyse(t), new Ledger());
    const t = make(true);
    assert.ok(analyse(t).firstOnset.booking!.index < analyse(t).firstOnset.seats!.index, "the metrics alone point at booking");
    assert.equal(first(t, "booking").passed, false);
    assert.match(first(t, "booking").finding, /2 of 2 failed booking requests .* failed inside seats/);
    assert.equal(first(t, "seats").passed, true);
    assert.equal(first(make(false), "booking").passed, true, "without trace proof the metrics stand");
  });

  await run("Log patterns: a gap between words works, and everything else stays literal and fast", async () => {
    // Real case: this pattern ruled out the right cause, because "*" was dropped and "." made literal.
    const line = "Hold HOLD-1142FC45 on seat D9 ended 0.3 s after it started; customers are promised at least 60 s";
    for (const p of ["Hold.*ended", "hold .+ ended", "Hold .*? ended", ".*Hold.*ended.*", "refused|Hold.*ended", "seat\\s+D9", "seat \\w+ ended"]) assert.ok(safePattern(p)!.test(line), p);
    for (const p of ["Hold.*refused", "ended.*Hold", "Hold. ended"]) assert.ok(!safePattern(p)!.test(line), p);
    // Patterns without a gap mean exactly what they did before.
    assert.equal(safePattern("timeout|refused")!.source, "timeout|refused");
    assert.equal(safePattern("v1.2 failed")!.source, "v1\\.2 failed");
    for (const p of ["", ".*", "|", "***"]) assert.equal(safePattern(p), null, p);
    const began = Date.now();
    safePattern("a.*".repeat(40))!.test("a".repeat(400) + "!");
    assert.ok(Date.now() - began < 200);
  });

  await run("Code fix: unsafe patches are refused before they run, and only known releases are patched", async () => {
    const good = readFileSync("deploy/atlas/pricing.mjs", "utf8");
    const test = 'import { test } from "node:test";\nimport { priceFor } from "./pricing.mjs";\ntest("x", () => priceFor("Signature", 1));';
    assert.equal(rejectCode(good, test), null);
    for (const bad of ['import fs from "node:fs";', "process.env.ATLAS_TOKEN;", "fetch('http://x');", "while (true) {}"]) assert.match(rejectCode(good + bad, test) ?? "", /may not use/);
    assert.match(rejectCode(good, test + '\nimport cp from "node:child_process";') ?? "", /may not import/);
    assert.match(rejectCode(good, "") ?? "", /empty/);
    // Real case: node refused a flag and exited 9. That must not count as "the test caught the bug".
    assert.equal(testsFailed({ ok: false, output: "node: bad option: --test-isolation=none" }), false);
    assert.equal(testsFailed({ ok: false, output: "# pass 0\n# fail 1" }), true);
    assert.equal(testsPassed({ ok: true, output: "" }), false);
    // Every shipped release must be patchable: a comment that trips the filter would block every fix.
    for (const [file, folder] of [["pricing.mjs", "atlas/releases/offer"], ["holds.mjs", "nightshift/releases/frontrow"]])
      assert.equal(rejectCode(readFileSync(`deploy/${folder}/${file}`, "utf8"), `import { x } from "./${file}";`, file), null, file);
    process.env.KAVAL_COMPANY = "atlas";
    const change: ChangeRecord = { ts: "2026-12-28T21:14:12Z", service: "pricing", kind: "deploy", detail: "image atlas:offer-00000000", previous: "image atlas:v5" };
    assert.equal(releaseOf({ changes: [change] }, "pricing"), null, "no stored source, no patch");
  });

  await run("Atlas: pod logs keep their service, level and support reference", async () => {
    const at = "2026-12-28T20:33:05.318Z";
    const names = Object.keys(ATLAS_CALLS);
    assert.deepEqual(parsePodLog(`[pod/checkout-74f4fb978-7pfgb/checkout] ${at} {"level":"error","msg":"POST http://payment:8080/v2/authorize returned HTTP 404","ref":"REQ-1"}`, names), {
      ts: at,
      service: "checkout",
      level: "ERROR",
      msg: "POST http://payment:8080/v2/authorize returned HTTP 404 (REQ-1)",
    });
    assert.equal(parsePodLog(`[pod/database-58f45677c9-dqzb5/database] ${at} FATAL: the database system is shutting down`, names)?.level, "ERROR");
    assert.equal(parsePodLog(`[pod/prometheus-67d66b9779-m6mmg/prometheus] ${at} error`, names), null);
  });

  await run("Problem 6: metrics are sent every 15 seconds and the live window is 10 minutes", async () => {
    const overlay = readFileSync("deploy/finale/collector-config.yaml", "utf8");
    assert.match(overlay, /metrics_flush_interval: 15s/);
    const install = readFileSync("deploy/finale/install.sh", "utf8");
    assert.match(install, /OTEL_METRIC_EXPORT_INTERVAL.*15000/);
    const { t } = await liveWindow(paymentOff);
    assert.equal(t.points * t.step_s, 600);
    assert.ok(t.metrics["checkout"]?.error_rate?.filter((v) => v === null).length === 0, "no gaps at 15 s steps");
  });

  await run("Problem 7: services are matched exactly (valkey-cart is never cart)", () => {
    assert.equal(serviceOfObject("valkey-cart-5d9c7b8f6-x2k4q", SERVICES), "valkey-cart");
    assert.equal(serviceOfObject("cart-7c9f8d6b5-abcde", SERVICES), "cart");
    assert.equal(serviceOfObject("valkey-cart-5d9c7b8f6", SERVICES), "valkey-cart");
    assert.equal(matchService("valkey-cart", SERVICES), "valkey-cart");
    assert.equal(matchService("cartographer", SERVICES), "cartographer");
    const spans = jaegerSpans([{ traceID: "t", processes: { p: { serviceName: "valkey-cart" } }, spans: [{ spanID: "a", operationName: "GET", startTime: 0, duration: 1, references: [], processID: "p", tags: [] }] }], SERVICES, "cart");
    assert.equal(spans[0].service, "valkey-cart");
  });

  await run("Problem 8: each metric is fetched for all services at once", async () => {
    const { calls } = await liveWindow(paymentOff);
    // 6 metrics (some try a second name) + 1 alerts query; never one per service.
    assert.ok(calls <= 14, `expected batched queries, got ${calls} calls for ${SERVICES.length} services`);
  });

  // ---- change watcher (step 3)
  const dep = (env: string, mem = "20Mi", replicas = 1, rev = 3) =>
    snapOf({
      metadata: { name: "checkout", namespace: "otel-demo", annotations: { "deployment.kubernetes.io/revision": String(rev) } },
      spec: { replicas, template: { spec: { containers: [{ name: "checkout", image: "otel/demo:2.0.2-checkout", env: [{ name: "PAYMENT_ADDR", value: env }, { name: "API_TOKEN", value: "s3cret" }], resources: { limits: { memory: mem } } }] } } },
      status: { availableReplicas: replicas },
    });

  await run("Watcher: a bad setting is recorded with old and new values and revisions", () => {
    const a = dep("payment:8080");
    const b = dep("payment-wrong:8080", "20Mi", 1, 4);
    const ch = diffSnaps(a, b, "2026-12-27T10:00:00Z");
    assert.equal(ch.length, 1);
    assert.deepEqual(ch[0], { ts: "2026-12-27T10:00:00Z", service: "checkout", kind: "config", detail: "env PAYMENT_ADDR=payment-wrong:8080", previous: "PAYMENT_ADDR=payment:8080", from_revision: 3, to_revision: 4 });
    assert.equal(a.env["checkout/API_TOKEN"], "(hidden)", "secret-looking values are never stored");
  });

  await run("Watcher: memory limit and copy-count changes are recorded", () => {
    const mem = diffSnaps(dep("p"), dep("p", "8Mi", 1, 4), "t");
    assert.equal(mem[0].kind, "resources");
    assert.equal(mem[0].previous, "limits.memory=20Mi");
    const scale = diffSnaps(dep("p"), dep("p", "20Mi", 0, 3), "t");
    assert.deepEqual([scale[0].kind, scale[0].from_replicas, scale[0].to_replicas], ["scale", 1, 0]);
  });

  await run("Watcher: OOMKilled and crash loops become events on the exact service", () => {
    const seen = new Set<string>();
    const pods = [
      { metadata: { name: "valkey-cart-5d9c7b8f6-x2k4q" }, status: { containerStatuses: [{ name: "valkey-cart", restartCount: 0, ready: true }] } },
      { metadata: { name: "cart-7c9f8d6b5-abcde" }, status: { containerStatuses: [{ name: "cart", restartCount: 2, ready: false, lastState: { terminated: { reason: "OOMKilled", finishedAt: "2026-12-27T10:00:05Z" } }, state: { waiting: { reason: "CrashLoopBackOff" } } }] } },
    ];
    const ev = podEvents(pods, SERVICES, seen, "2026-12-27T10:00:10Z");
    assert.deepEqual(ev.map((e) => `${e.service}:${e.reason}`), ["cart:OOMKilled", "cart:BackOff"]);
    assert.equal(podEvents(pods, SERVICES, seen, "x").length, 0, "the same event is not recorded twice");
  });

  await run("Fix: undo to the exact earlier revision, or restore the copy count; both on the allowlist", () => {
    const base: Telemetry = { start: "2026-12-27T10:00:00Z", step_s: 15, points: 40, services: ["checkout", "payment"], topology: {}, source: "test", metrics: {}, logs: [], spans: [], events: [], alerts: [], missing: [], changes: [] };
    const undo = proposeAction("checkout", "bad_config", { ...base, changes: [{ ts: "2026-12-27T10:07:00Z", service: "checkout", kind: "config", detail: "env PAYMENT_ADDR=x", previous: "PAYMENT_ADDR=y", from_revision: 3, to_revision: 4 }] });
    assert.match(undo!.apply_command, /^kubectl rollout undo deployment\/checkout --to-revision=3 -n /);
    assert.equal(undo!.target?.revision, 4);
    assert.ok(checkPolicy(undo!.apply_command).ok);
    const scale = proposeAction("payment", "crash", { ...base, changes: [{ ts: "2026-12-27T10:07:00Z", service: "payment", kind: "scale", detail: "replicas=0", previous: "replicas=1", from_replicas: 1, to_replicas: 0 }] });
    assert.match(scale!.apply_command, /^kubectl scale deployment\/payment --replicas=1 -n /);
    assert.ok(checkPolicy(scale!.apply_command).ok);
    assert.equal(checkPolicy("kubectl rollout undo deployment/checkout --to-revision=3; rm -rf / -n otel-demo").ok, false);
    assert.equal(checkPolicy("kubectl delete deployment/checkout -n otel-demo").ok, false);
  });

  await run("Fix: a code fault with no recorded change gets no fix (drill L5)", () => {
    const t: Telemetry = { start: "2026-12-27T10:00:00Z", step_s: 15, points: 40, services: ["payment"], topology: {}, source: "test", metrics: {}, logs: [], spans: [], events: [], alerts: [], missing: [], changes: [] };
    assert.equal(proposeAction("payment", "other", t), null);
    assert.equal(proposeAction("payment", "bad_config", t), null);
  });

  await run("Fix: only a recent change that is still active is reversed; never a correction or an old one", () => {
    const START = Date.parse("2026-12-28T14:00:00Z");
    const at = (min: number) => new Date(START + min * 60_000).toISOString();
    const base: Telemetry = { start: at(0), step_s: 15, points: 40, services: ["checkout", "payment"], topology: {}, source: "test", metrics: {}, logs: [], spans: [], events: [], alerts: [], missing: [], changes: [] };
    const onset = at(8);
    const fix = (service: string, changes: ChangeRecord[], when = onset) => proposeAction(service, "other", { ...base, changes }, when)?.apply_command ?? null;
    const addr = (min: number, from: string, to: string, r: number): ChangeRecord => ({ ts: at(min), service: "checkout", kind: "config", detail: `env PAYMENT_ADDR=${to}`, previous: `PAYMENT_ADDR=${from}`, from_revision: r, to_revision: r + 1 });
    const other = (min: number, r: number): ChangeRecord => ({ ts: at(min), service: "checkout", kind: "config", detail: "env LOG_LEVEL=debug", previous: "LOG_LEVEL=info", from_revision: r, to_revision: r + 1 });
    const copies = (min: number, from: number, to: number, by_kaval?: boolean): ChangeRecord => ({ ts: at(min), service: "payment", kind: "scale", detail: `replicas=${to}`, previous: `replicas=${from}`, from_replicas: from, to_replicas: to, ...(by_kaval ? { by_kaval } : {}) });

    assert.match(fix("checkout", [addr(7, "good", "bad", 1)])!, /--to-revision=1 /, "a fresh bad change is reversed");
    assert.equal(fix("checkout", [addr(2, "good", "bad", 1), addr(5, "bad", "good", 2)]), null, "a correction is never reversed");
    assert.match(fix("checkout", [addr(1, "good", "bad", 1), addr(3, "bad", "good", 2), addr(7, "good", "bad", 3)])!, /--to-revision=3 /, "the same fault again is still reversed");
    assert.match(fix("checkout", [addr(-1, "v1", "v2", 1), addr(2, "v2", "v3", 2), addr(4, "v3", "v2", 3), addr(7, "v2", "v3", 4)])!, /--to-revision=4 /);
    assert.equal(fix("checkout", [addr(-1, "v1", "v2", 1), addr(2, "v2", "v3", 2), addr(4, "v3", "v2", 3)]), null, "a correction to a later good value counts too");
    assert.equal(fix("checkout", [addr(-3, "good", "bad", 1)]), null, "11 minutes before the trouble is too old");
    assert.match(fix("checkout", [addr(-1.5, "good", "bad", 1)])!, /--to-revision=1 /, "9.5 minutes before is not");
    assert.equal(fix("checkout", [addr(9, "good", "bad", 1)]), null, "a change after the trouble began is not the cause");
    assert.match(fix("checkout", [addr(8.25, "good", "bad", 1)])!, /--to-revision=1 /, "recorded 15 s late is fine");
    assert.equal(fix("checkout", [other(1, 1), addr(2, "good", "bad", 2), addr(5, "bad", "good", 3)]), null, "no rollback past a correction to another setting");

    assert.match(fix("payment", [copies(7, 1, 0)])!, /--replicas=1 /);
    assert.equal(fix("payment", [copies(1, 1, 0), copies(3, 0, 1, true)]), null, "payment is already back at 1 copy, so scaling would not help");
    assert.match(fix("payment", [copies(1, 1, 0), copies(3, 0, 1, true), copies(7, 1, 0)])!, /--replicas=1 /, "switched off a second time");
    // Live collection hides Kaval's own fixes from the investigation, but they still count here.
    const shown = markSettled([copies(1, 1, 0), copies(3, 0, 1, true)]).filter((c) => !c.by_kaval);
    assert.equal(fix("payment", shown), null, "still settled after Kaval's own fix is hidden");
    assert.match(readFileSync("src/lib/sources/live.ts", "utf8"), /markSettled\(recentChanges\(0, /, "live collection marks before it hides");
  });

  // ---- sign-in, alerts and the incident loop (steps 4 to 6)
  await run("Sign-in: named codes, signed session, a viewer cannot approve", async () => {
    process.env.KAVAL_ACCESS_CODES = "Stuthi:approver:a1b2c3d4,Judge:viewer:e5f6a7b8";
    const { personForCode, sessionValue, personFromValue, sessionCookie } = await import("../src/lib/live/auth");
    const { signedIn } = await import("../src/lib/live/http");
    assert.equal(personForCode("nope"), null);
    const judge = personForCode("e5f6a7b8")!;
    assert.deepEqual(judge, { name: "Judge", role: "viewer" });
    const cookie = sessionCookie(judge).split(";")[0];
    const asJudge = new Request("http://x", { headers: { cookie } });
    const r = signedIn(asJudge, "approver");
    assert.ok("error" in r && r.error.status === 403, "viewer must be refused");
    const forged = sessionValue({ name: "Judge", role: "approver" }).replace(/\.[^.]+$/, ".0000");
    assert.equal(personFromValue(forged), null, "a tampered session is refused");
    const stuthi = signedIn(new Request("http://x", { headers: { cookie: sessionCookie(personForCode("a1b2c3d4")).split(";")[0] } }), "approver");
    assert.ok("person" in stuthi && stuthi.person.name === "Stuthi");
  });

  await run("Alerts: repeat alerts fold into one open incident; approval needs the incident to be ready", async () => {
    const { mkdtempSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    process.env.KAVAL_DATA_DIR = mkdtempSync(`${tmpdir()}/kaval-live-`);
    process.env.KAVAL_INVESTIGATE_DELAY_S = "3600"; // no investigation in this test
    process.env.KAVAL_LIVE = "true";
    const { receiveAlerts, approveIncident } = await import("../src/lib/live/incidents");
    const fire = (name: string, svc: string) => ({ status: "firing", labels: { alertname: name, service_name: svc }, startsAt: new Date().toISOString() });
    const a = await receiveAlerts({ alerts: [fire("HighErrorRate", "checkout")] });
    const b = await receiveAlerts({ alerts: [fire("HighErrorRate", "checkout"), fire("HighErrorRate", "frontend")] });
    assert.equal(a.folded, false);
    assert.equal(b.folded, true);
    assert.equal(a.incident!.id, b.incident!.id, "one outage, one incident");
    assert.equal(b.incident!.alerts.length, 2);
    assert.equal(b.incident!.alerts[0].count, 2);
    assert.equal(b.incident!.state, "open");
    process.env.KAVAL_SECRET = "short";
    const noSecret = await approveIncident(a.incident!.id, "Stuthi");
    assert.ok(!noSecret.ok && noSecret.status === 503, "live mode refuses to act without a real KAVAL_SECRET");
  });

  await run("Approvals expire after 10 minutes and work once", async () => {
    const { approvalToken, checkApproval } = await import("../src/lib/actions");
    const cmd = "kubectl scale deployment/payment --replicas=1 -n otel-demo";
    const tok = approvalToken("inv-9", "A-9", cmd);
    assert.equal(checkApproval("inv-9", "A-9", cmd, tok), "ok");
    assert.equal(checkApproval("inv-9", "A-9", cmd, tok), "used");
    assert.equal(checkApproval("inv-9", "A-9", cmd, approvalToken("inv-9", "A-9", cmd, Date.now() - 601_000)), "expired");
  });

  await run("Recovery: only real numbers count; an error or an empty reply from Prometheus is never 'recovered'", async () => {
    const { loadIncidents, recoveryTick } = await import("../src/lib/live/incidents");
    type Reply = { status: number; short: string | null; long: string | null }; // values for the 30 s and 1 min windows
    let reply: Reply = { status: 200, short: null, long: null };
    const asked: string[] = [];
    const server = createServer((req, res) => {
      const q = new URL(req.url ?? "/", "http://x").searchParams.get("query") ?? "";
      asked.push(q);
      const v = q.includes("[30s]") ? reply.short : reply.long;
      res.statusCode = reply.status;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(reply.status === 200 ? { status: "success", data: { result: v === null ? [] : [{ metric: { service_name: "checkout" }, value: [0, v] }] } } : { status: "error", error: "overloaded" }));
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const saved = { prom: process.env.PROM_URL, rec: process.env.KAVAL_RECOVER_S, up: process.env.KAVAL_GIVE_UP_S };
    process.env.PROM_URL = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    process.env.KAVAL_RECOVER_S = "0"; // decide on the first reading, so the test does not wait
    process.env.KAVAL_GIVE_UP_S = "0";
    const check = async (r: Reply) => {
      reply = r;
      const at = new Date().toISOString();
      const id = `INC-rec-${Math.random().toString(36).slice(2, 8)}`;
      const list = await loadIncidents();
      list.push({ id, source: "live", state: "checking", title: "t", alerts: [], times: { alert_at: at, applied_at: at }, watch: { service: "checkout", metric: "error_rate", baseline: 0, points: [] }, log: [] });
      const inc = list[list.length - 1];
      await recoveryTick(id);
      return inc;
    };
    try {
      const down = await check({ status: 503, short: null, long: null });
      assert.equal(down.state, "not_recovered", "an error reply is not a recovery");
      const empty = await check({ status: 200, short: null, long: null });
      assert.equal(empty.state, "not_recovered", "an empty reply is not a recovery");
      assert.match(empty.recovery!.note!, /could not confirm/i);
      assert.equal(empty.watch!.points.at(-1)!.v, null, "the chart shows a gap, not 0%");
      assert.equal((await check({ status: 200, short: "0", long: "0" })).state, "recovered", "a real 0% is a recovery");
      assert.equal((await check({ status: 200, short: null, long: "0" })).state, "recovered", "one late sample does not hide a recovery");
      const broken = await check({ status: 200, short: "0.5", long: "0.5" });
      assert.equal(broken.state, "not_recovered");
      assert.match(broken.recovery!.note!, /not back to normal/i);
      assert.ok(asked.length && asked.every((q) => /and on \(service_name\) \(sum by .* > 0\)$/.test(q)), "a service without traffic is unknown, never recovered");
    } finally {
      server.close();
      for (const [k, v] of [["PROM_URL", saved.prom], ["KAVAL_RECOVER_S", saved.rec], ["KAVAL_GIVE_UP_S", saved.up]] as const) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  await run("Approvals: two at once, one goes through and the fix runs once; a refused fix releases the lock", async () => {
    const { loadIncidents, approveIncident: approve } = await import("../src/lib/live/incidents");
    const { proposalSig } = await import("../src/lib/actions");
    // Avoid shell stubs. On Windows they can fall through to an installed kubectl.
    const calls: string[] = [];
    const fake = async (args: string[]) => {
      calls.push(args.join(" "));
      if (args[0] === "get") {
        return JSON.stringify({
          metadata: { name: "payment", namespace: "otel-demo", annotations: { "deployment.kubernetes.io/revision": "4" } },
          spec: { replicas: 0, template: { spec: { containers: [] } } },
        });
      }
      if (args.includes("--dry-run=server")) return "dry ok";
      await new Promise(resolve => setTimeout(resolve, 300));
      return "scaled";
    };
    const approveIncident = (id: string, actor: string) => approve(id, actor, fake);
    const savedSecret = process.env.KAVAL_SECRET;
    process.env.KAVAL_SECRET = "x".repeat(40);
    const make = (id: string, replicas: number): { id: string; action: ProposedAction } => {
      const action: ProposedAction = { id: "A-payment", title: "Scale payment back to 1", command: "", apply_command: "kubectl scale deployment/payment --replicas=1 -n otel-demo", diff: "", risk: "low", reversible: true, target: { namespace: "otel-demo", deployment: "payment", replicas } };
      action.sig = proposalSig(`inv-${id}`, action);
      return { id, action };
    };
    try {
      const list = await loadIncidents();
      const race = make("INC-race", 0);
      list.push({ id: race.id, source: "live", state: "awaiting_approval", title: "t", alerts: [], times: { alert_at: new Date().toISOString() }, investigation_id: "inv-INC-race", action: race.action, log: [] });
      const [x, y] = await Promise.all([approveIncident(race.id, "Pavan"), approveIncident(race.id, "Stuthi")]);
      assert.equal([x.ok, y.ok].filter(Boolean).length, 1, "exactly one approval goes through");
      const loser = x.ok ? y : x;
      assert.equal(loser.ok, false);
      assert.equal(loser.status, 409);
      const realChanges = calls.filter((l) => l.startsWith("scale") && !l.includes("dry-run"));
      assert.equal(calls.filter(l => l.includes("dry-run")).length, 1);
      assert.equal(realChanges.length, 1, "the cluster is changed once");
      assert.equal((x.ok ? x : y).incident!.apply!.before_replicas, 0, "the copy count before the fix is kept for undo");

      const stale = make("INC-stale", 5); // the copies no longer match what Kaval saw
      list.push({ id: stale.id, source: "live", state: "awaiting_approval", title: "t", alerts: [], times: { alert_at: new Date().toISOString() }, investigation_id: "inv-INC-stale", action: stale.action, log: [] });
      const refused = await approveIncident(stale.id, "Pavan");
      assert.equal(refused.ok, false);
      assert.equal(refused.status, 409);
      assert.equal(refused.incident!.state, "awaiting_approval", "the lock is released so an approver can try again");
      assert.equal(refused.incident!.approval, undefined);
    } finally {
      if (savedSecret === undefined) delete process.env.KAVAL_SECRET;
      else process.env.KAVAL_SECRET = savedSecret;
    }
  });

  await run("Undo: a scale fix goes back to the earlier copy count, never to 0; a rollback fix goes back to its revision", async () => {
    const { loadIncidents, recoveryTick } = await import("../src/lib/live/incidents");
    const saved = { prom: process.env.PROM_URL, up: process.env.KAVAL_GIVE_UP_S };
    process.env.PROM_URL = "http://127.0.0.1:9"; // nothing listens here, so recovery is never confirmed
    process.env.KAVAL_GIVE_UP_S = "0";
    const undoFor = async (cmd: string, apply: { before_replicas?: number; before_revision?: number; after_revision?: number }) => {
      const at = new Date().toISOString();
      const id = `INC-undo-${Math.random().toString(36).slice(2, 8)}`;
      const action: ProposedAction = { id: "A", title: "t", command: "", apply_command: cmd, diff: "", risk: "low", reversible: true, target: { namespace: "otel-demo", deployment: "payment" } };
      const list = await loadIncidents();
      list.push({ id, source: "live", state: "checking", title: "t", alerts: [], times: { alert_at: at, applied_at: at }, action, apply, watch: { service: "checkout", metric: "error_rate", baseline: 0, points: [] }, log: [] });
      const inc = list[list.length - 1];
      await recoveryTick(id);
      assert.equal(inc.state, "not_recovered");
      return inc;
    };
    try {
      const scale = "kubectl scale deployment/payment --replicas=4 -n otel-demo";
      const up = await undoFor(scale, { before_replicas: 2, before_revision: 4, after_revision: 4 });
      assert.equal(up.undo?.command, "kubectl scale deployment/payment --replicas=2 -n otel-demo");
      assert.ok(checkPolicy(up.undo!.command).ok, "the undo is on the allowlist");
      const fromZero = await undoFor(scale, { before_replicas: 0, before_revision: 4, after_revision: 4 });
      assert.equal(fromZero.undo, undefined, "undoing to 0 copies would switch the service off again");
      assert.match(fromZero.log.at(-1)!.text, /person/i);
      const same = await undoFor(scale, { before_replicas: 4, before_revision: 4, after_revision: 4 });
      assert.equal(same.undo, undefined, "no undo when nothing would change");
      const roll = await undoFor("kubectl rollout undo deployment/payment --to-revision=3 -n otel-demo", { before_replicas: 1, before_revision: 4, after_revision: 5 });
      assert.equal(roll.undo?.command, "kubectl rollout undo deployment/payment --to-revision=4 -n otel-demo");
    } finally {
      for (const [k, v] of [["PROM_URL", saved.prom], ["KAVAL_GIVE_UP_S", saved.up]] as const) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  // keep the type import used
  void (null as unknown as DeploySnap);

  if (failed) {
    console.error(`\n${failed} live test(s) failed.`);
    process.exit(1);
  }
  console.log("\nAll live-mode tests passed.");
})();
