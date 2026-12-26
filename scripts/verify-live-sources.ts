/*
 * Local verification for Person 1's LiveSource adapters, record-fixture.ts,
 * GCP adapter fallback behavior, and remediation safety gates using an
 * in-process mock HTTP server (no real Docker/kind cluster required).
 *
 * Run: npx tsx scripts/verify-live-sources.ts
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
import { collectLiveTelemetry, liveSourceConfigured, OTEL_SERVICES } from "../src/lib/sources/live";
import { collectGcpTelemetry, gcpSourceConfigured } from "../src/lib/sources/gcp";
import { investigate } from "../src/lib/investigate";
import { checkPolicy, verifyApproval } from "../src/lib/actions";

const POINTS = 60;
const STEP_S = 15;

function makePromSeries(startMs: number, svc: string, query: string): [number, string][] {
  const vals: [number, string][] = [];
  for (let i = 0; i < POINTS; i++) {
    const ts = Math.floor((startMs + i * STEP_S * 1000) / 1000);
    let v = 0;
    if (query.includes("STATUS_CODE_ERROR")) {
      if (svc === "valkey-cart" && i >= 36) v = 0.85;
      else if (svc === "cart" && i >= 38) v = 0.55;
      else if (svc === "frontend" && i >= 40) v = 0.3;
    } else if (query.includes("histogram_quantile")) {
      v = svc === "valkey-cart" && i >= 36 ? 450 : 12;
    } else if (query.includes("container_memory_working_set_bytes")) {
      v = 64;
    } else if (query.includes("container_cpu_usage_seconds_total")) {
      v = 0.1;
    }
    vals.push([ts, String(v)]);
  }
  return vals;
}

(async () => {
  const endMs = Date.now();
  const startMs = endMs - POINTS * STEP_S * 1000;

  // Mock observability server: Prometheus + Loki + OpenSearch + Jaeger
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    res.setHeader("Content-Type", "application/json");

    if (url.pathname === "/api/v1/query_range") {
      const q = url.searchParams.get("query") ?? "";
      if (q.includes("ALERTS")) {
        const ts = Math.floor((startMs + 40 * STEP_S * 1000) / 1000);
        res.end(
          JSON.stringify({
            data: {
              result: [
                {
                  metric: { alertname: "HighErrorRate", service: "frontend", severity: "critical" },
                  values: [[ts, "1"]],
                },
                {
                  metric: { alertname: "RedisErrors", service: "valkey-cart", severity: "critical" },
                  values: [[ts, "1"]],
                },
              ],
            },
          }),
        );
        return;
      }
      // Batched queries: one series per service, keyed by the query's "by (label)".
      const label = q.match(/by \(([a-z_]+)/)?.[1] ?? "service_name";
      if (/restarts|available/.test(q)) {
        res.end(JSON.stringify({ data: { result: [] } }));
        return;
      }
      res.end(JSON.stringify({ data: { result: OTEL_SERVICES.map((svc) => ({ metric: { [label]: svc }, values: makePromSeries(startMs, svc, q) })) } }));
      return;
    }

    if (url.pathname === "/loki/api/v1/query_range") {
      const ns = `${startMs + 36 * STEP_S * 1000}000000`;
      res.end(
        JSON.stringify({
          data: {
            result: [
              {
                stream: { service_name: "valkey-cart" },
                values: [[ns, "ERROR connection refused on valkey-cart:6379"]],
              },
            ],
          },
        }),
      );
      return;
    }

    if (url.pathname.endsWith("/_search")) {
      res.end(
        JSON.stringify({
          hits: {
            hits: [
              {
                _source: {
                  "@timestamp": new Date(startMs + 38 * STEP_S * 1000).toISOString(),
                  SeverityText: "ERROR",
                  Body: "cart failed calling valkey-cart: connection refused",
                  Resource: { "service.name": "cart" },
                },
              },
            ],
          },
        }),
      );
      return;
    }

    if (url.pathname === "/api/traces") {
      const svc = url.searchParams.get("service") ?? "";
      if (svc === "cart") {
        res.end(
          JSON.stringify({
            data: [
              {
                traceID: "tr-1",
                processes: { p1: { serviceName: "cart" }, p2: { serviceName: "valkey-cart" } },
                spans: [
                  {
                    spanID: "sp-1",
                    operationName: "POST /cart",
                    startTime: (startMs + 36 * STEP_S * 1000) * 1000,
                    duration: 20000,
                    references: [],
                    processID: "p1",
                    tags: [{ key: "error", value: true }],
                  },
                  {
                    spanID: "sp-2",
                    operationName: "SET",
                    startTime: (startMs + 36 * STEP_S * 1000) * 1000,
                    duration: 15000,
                    references: [{ spanID: "sp-1" }],
                    processID: "p2",
                    tags: [{ key: "error", value: true }],
                  },
                ],
              },
            ],
          }),
        );
        return;
      }
      res.end(JSON.stringify({ data: [] }));
      return;
    }

    res.statusCode = 404;
    res.end(JSON.stringify({ error: "not found" }));
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  assert(addr && typeof addr === "object");
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const tmp = mkdtempSync(join(tmpdir(), "kaval-rec-"));
  try {
    // 1. LiveSource collection + deterministic investigation
    assert.equal(liveSourceConfigured({}), false);
    assert.equal(liveSourceConfigured({ PROM_URL: baseUrl }), true);

    const telemetry = await collectLiveTelemetry({
      endMs,
      points: POINTS,
      stack: "otel",
      promUrl: baseUrl,
      lokiUrl: baseUrl,
      opensearchUrl: baseUrl,
      jaegerUrl: baseUrl,
      includeK8sEvents: false,
      includeDockerEvents: false,
    });
    assert.equal(telemetry.services.length, 17);
    assert(telemetry.logs.length >= 2, "expected Loki + OpenSearch logs");
    assert(telemetry.spans.length >= 2, "expected Jaeger spans");
    assert(telemetry.alerts.length >= 2, "expected Prometheus ALERTS");
    assert(telemetry.topology?.cart?.includes("valkey-cart"), "expected inferred topology edge");

    const verdict = await investigate(telemetry, { useGemini: false });
    assert.equal(verdict.top?.service, "valkey-cart", `expected valkey-cart, got ${verdict.top?.service}`);

    // 2. record-fixture.ts writes valid Scenario JSON to --out dir
    await execFileAsync(
      "./node_modules/.bin/tsx",
      [
        "scripts/record-fixture.ts",
        "R99",
        "--stack",
        "otel",
        "--out",
        tmp,
        "--no-k8s-events",
        "--fault-type",
        "crash",
        "--truth-service",
        "valkey-cart",
      ],
      {
        env: {
          ...process.env,
          PROM_URL: baseUrl,
          LOKI_URL: baseUrl,
          OPENSEARCH_URL: baseUrl,
          JAEGER_URL: baseUrl,
        },
      },
    );
    const recorded = JSON.parse(readFileSync(join(tmp, "R99.json"), "utf8"));
    assert.equal(recorded.id, "R99");
    assert.equal(recorded.truth.service, "valkey-cart");
    assert(recorded.provenance.startsWith("recorded from otel"));
    assert(recorded.telemetry.logs.length >= 2);

    // 3. GCP adapter cleanly reports missing config when unset
    assert.equal(gcpSourceConfigured({}), false);
    const gcp = await collectGcpTelemetry({ projectId: undefined });
    assert.equal(gcp.missing.length, 3);

    // 4. Policy & approval gate sanity check
    assert.equal(checkPolicy("kubectl delete namespace default").ok, false);
    assert.equal(checkPolicy("kubectl rollout undo deployment/cartservice -n default").ok, true);
    assert.equal(verifyApproval("inv-1", "A-1", "kubectl rollout undo deployment/cartservice -n default", undefined), false);

    console.log("OK: LiveSource, record-fixture, GCP fallback, investigate(), and safety gates all passed.");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
    server.close();
  }
})();
