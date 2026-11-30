/*
 * Record a real 15-minute telemetry window from YOUR cluster into the fixture format,
 * so a synthetic scenario can be replaced by a recording.
 *
 *   npx tsx scripts/record-fixture.ts S04 [--end 2026-12-01T10:30:00Z]
 *
 * Needs: PROM_URL (Prometheus), optionally LOKI_URL, JAEGER_URL, and kubectl.
 * Default PromQL assumes the OpenTelemetry Collector spanmetrics connector plus cAdvisor
 * and kube-state-metrics. Edit QUERIES if your setup names metrics differently.
 * Anything that cannot be fetched is recorded under `missing`, never invented.
 *
 * STATUS: written for the team's kind cluster; not yet run against one in this build.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SERVICES } from "../src/lib/topology";
import type { Scenario, Telemetry, MetricName, LogLine, Span, K8sEvent, FiredAlert } from "../src/lib/types";

const id = process.argv[2];
if (!id) throw new Error("usage: record-fixture.ts <scenario id> [--end ISO]");
const endArg = process.argv.indexOf("--end");
const end = endArg > 0 ? Date.parse(process.argv[endArg + 1]) : Date.now();
const STEP = 15;
const POINTS = 60;
const start = end - POINTS * STEP * 1000;
const PROM = process.env.PROM_URL;
const LOKI = process.env.LOKI_URL;
const JAEGER = process.env.JAEGER_URL;

const QUERIES: Record<MetricName, (svc: string) => string> = {
  error_rate: (s) =>
    `sum(rate(traces_span_metrics_calls_total{service_name="${s}",status_code="STATUS_CODE_ERROR"}[1m])) / clamp_min(sum(rate(traces_span_metrics_calls_total{service_name="${s}"}[1m])), 1e-9)`,
  p95_ms: (s) => `histogram_quantile(0.95, sum by (le) (rate(traces_span_metrics_duration_milliseconds_bucket{service_name="${s}"}[1m])))`,
  restarts: (s) => `sum(kube_pod_container_status_restarts_total{pod=~"${s}-.*"})`,
  cpu: (s) => `sum(rate(container_cpu_usage_seconds_total{pod=~"${s}-.*",container!=""}[1m]))`,
  mem_mb: (s) => `sum(container_memory_working_set_bytes{pod=~"${s}-.*",container!=""}) / 1048576`,
};

async function prom(q: string): Promise<(number | null)[]> {
  const u = `${PROM}/api/v1/query_range?query=${encodeURIComponent(q)}&start=${start / 1000}&end=${end / 1000 - STEP}&step=${STEP}`;
  const r = await fetch(u);
  if (!r.ok) throw new Error(`prometheus ${r.status}`);
  const j = (await r.json()) as { data: { result: { values: [number, string][] }[] } };
  const vals = j.data.result[0]?.values ?? [];
  const out: (number | null)[] = Array(POINTS).fill(null);
  for (const [t, v] of vals) {
    const i = Math.round((t * 1000 - start) / 1000 / STEP);
    if (i >= 0 && i < POINTS) out[i] = Number.isFinite(+v) ? +(+v).toFixed(4) : null;
  }
  return out;
}

(async () => {
  const t: Telemetry = { start: new Date(start).toISOString(), step_s: STEP, points: POINTS, services: [...SERVICES], metrics: {}, logs: [], spans: [], events: [], changes: [], alerts: [], missing: [] };

  if (!PROM) t.missing.push({ source: "metric", reason: "PROM_URL not set" });
  else
    for (const s of SERVICES) {
      t.metrics[s] = {};
      for (const m of Object.keys(QUERIES) as MetricName[]) {
        try {
          t.metrics[s]![m] = (await prom(QUERIES[m](s))) as number[];
        } catch (e) {
          t.missing.push({ source: "metric", service: s, reason: `${m}: ${(e as Error).message}` });
        }
      }
    }

  if (!LOKI) t.missing.push({ source: "log", reason: "LOKI_URL not set" });
  else {
    try {
      const q = encodeURIComponent(`{namespace="default"} |~ "(?i)error|warn|exception|timeout|refused"`);
      const r = await fetch(`${LOKI}/loki/api/v1/query_range?query=${q}&start=${start}000000&end=${end}000000&limit=2000`);
      const j = (await r.json()) as { data: { result: { stream: Record<string, string>; values: [string, string][] }[] } };
      for (const st of j.data.result) {
        const service = st.stream.app ?? st.stream.container ?? "unknown";
        for (const [ns, line] of st.values) {
          const level: LogLine["level"] = /error|exception|refused/i.test(line) ? "ERROR" : "WARN";
          t.logs.push({ ts: new Date(Number(ns.slice(0, -6))).toISOString(), service, level, msg: line.slice(0, 400) });
        }
      }
      t.logs.sort((a, b) => a.ts.localeCompare(b.ts));
    } catch (e) {
      t.missing.push({ source: "log", reason: `loki: ${(e as Error).message}` });
    }
  }

  if (!JAEGER) t.missing.push({ source: "trace", reason: "JAEGER_URL not set" });
  else {
    try {
      for (const s of SERVICES) {
        const r = await fetch(`${JAEGER}/api/traces?service=${s}&start=${start}000&end=${end}000&limit=5`);
        const j = (await r.json()) as { data: { traceID: string; spans: { spanID: string; operationName: string; startTime: number; duration: number; references: { spanID: string }[]; processID: string; tags: { key: string; value: unknown }[] }[]; processes: Record<string, { serviceName: string }> }[] };
        for (const tr of j.data ?? [])
          for (const sp of tr.spans)
            t.spans.push({
              trace_id: tr.traceID,
              span_id: sp.spanID,
              parent: sp.references[0]?.spanID,
              service: tr.processes[sp.processID]?.serviceName ?? s,
              op: sp.operationName,
              ts: new Date(sp.startTime / 1000).toISOString(),
              duration_ms: Math.round(sp.duration / 1000),
              status: sp.tags.some((x) => x.key === "error" && x.value === true) ? "ERROR" : "OK",
            } satisfies Span);
      }
    } catch (e) {
      t.missing.push({ source: "trace", reason: `jaeger: ${(e as Error).message}` });
    }
  }

  try {
    const ev = JSON.parse(execFileSync("kubectl", ["get", "events", "-n", "default", "-o", "json"], { encoding: "utf8" })) as { items: { lastTimestamp: string; involvedObject: { kind: string; name: string }; reason: string; message: string }[] };
    for (const e of ev.items) {
      const ts = Date.parse(e.lastTimestamp);
      if (ts < start || ts > end) continue;
      const service = SERVICES.find((s) => e.involvedObject.name.startsWith(s)) ?? e.involvedObject.name;
      t.events.push({ ts: new Date(ts).toISOString(), object: `${e.involvedObject.kind.toLowerCase()}/${e.involvedObject.name}`, service, reason: e.reason, message: e.message } satisfies K8sEvent);
    }
  } catch (e) {
    t.missing.push({ source: "event", reason: `kubectl: ${(e as Error).message.slice(0, 120)}` });
  }

  // Alerts: derive from Prometheus ALERTS series if present.
  if (PROM) {
    try {
      const r = await fetch(`${PROM}/api/v1/query_range?query=${encodeURIComponent('ALERTS{alertstate="firing"}')}&start=${start / 1000}&end=${end / 1000}&step=60`);
      const j = (await r.json()) as { data: { result: { metric: Record<string, string>; values: [number, string][] }[] } };
      for (const s of j.data.result)
        for (const [ts] of s.values)
          t.alerts.push({ ts: new Date(ts * 1000).toISOString(), name: s.metric.alertname, service: s.metric.service ?? s.metric.app ?? "unknown", severity: s.metric.severity === "critical" ? "critical" : "warning" } satisfies FiredAlert);
    } catch (e) {
      t.missing.push({ source: "alert", reason: `alerts: ${(e as Error).message}` });
    }
  }

  const path = join(__dirname, "..", "src", "fixtures", `${id}.json`);
  let prev: Partial<Scenario> = {};
  try {
    prev = JSON.parse(readFileSync(path, "utf8"));
  } catch {}
  const sc = { ...prev, id, provenance: `recorded from cluster ${new Date().toISOString()} by scripts/record-fixture.ts`, telemetry: t };
  writeFileSync(path, JSON.stringify(sc));
  console.log(`wrote ${path}: ${t.logs.length} logs, ${t.spans.length} spans, ${t.events.length} events, missing: ${t.missing.length}`);
})();
