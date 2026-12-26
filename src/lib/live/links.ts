// Links from each evidence tag to the same item in the shop's own dashboards, so judges
// can check Kaval against Grafana and Jaeger. Pure functions: safe in the browser.
// Datasource ids are the OTel Demo's provisioned ones.

import type { Evidence, LogLine, Span } from "../types";

const PROM = { type: "prometheus", uid: "webstore-metrics" };
const LOGS = { type: "grafana-opensearch-datasource", uid: "webstore-logs" };

const METRIC_EXPR: Record<string, (s: string) => string> = {
  error_rate: (s) =>
    `sum(rate(traces_span_metrics_calls_total{service_name="${s}",status_code="STATUS_CODE_ERROR"}[1m])) / sum(rate(traces_span_metrics_calls_total{service_name="${s}"}[1m]))`,
  p95_ms: (s) => `histogram_quantile(0.95, sum by (le) (rate(traces_span_metrics_duration_milliseconds_bucket{service_name="${s}"}[1m])))`,
  available: (s) => `k8s_deployment_available{k8s_deployment_name="${s}"}`,
  down: (s) => `k8s_deployment_available{k8s_deployment_name="${s}"}`,
  absent: (s) => `sum(rate(traces_span_metrics_calls_total{service_name="${s}"}[1m]))`,
  mem_mb: (s) => `sum(container_memory_working_set_bytes{namespace="otel-demo",container="${s}"}) / 1048576`,
  cpu: (s) => `sum(rate(container_cpu_usage_seconds_total{namespace="otel-demo",container="${s}"}[1m]))`,
  restarts: (s) => `k8s_container_restarts{k8s_container_name="${s}"}`,
};

function explore(shop: string, query: Record<string, unknown>, fromMs: number, toMs: number): string {
  const panes = { a: { datasource: (query.datasource as { uid: string }).uid, queries: [{ refId: "A", ...query }], range: { from: String(fromMs), to: String(toMs) } } };
  return `${shop}/grafana/explore?schemaVersion=1&orgId=1&panes=${encodeURIComponent(JSON.stringify(panes))}`;
}

/** Where to check this evidence item in the shop's own tools, or null. */
export function evidenceLink(e: Evidence, shopUrl: string | null | undefined): { href: string; label: string } | null {
  if (!shopUrl) return null;
  const shop = shopUrl.replace(/\/$/, "");
  const at = Date.parse(e.ts);
  const from = at - 5 * 60 * 1000;
  const to = Math.max(Date.parse(e.ts_end ?? e.ts), at) + 5 * 60 * 1000;
  if (e.source === "trace") {
    const id = (e.raw as Span[])?.[0]?.trace_id;
    return id ? { href: `${shop}/jaeger/ui/trace/${id}`, label: "Open in Jaeger" } : null;
  }
  if (e.source === "log") {
    const lines = (e.raw as LogLine[]) ?? [];
    const traced = lines.find((l) => l.trace_id);
    if (traced) return { href: `${shop}/jaeger/ui/trace/${traced.trace_id}`, label: "Open this request in Jaeger" };
    return {
      href: explore(shop, { datasource: LOGS, query: `resource.service.name:"${e.service}" AND NOT severity.text:Info`, queryType: "lucene", metrics: [{ type: "logs", id: "1" }] }, from, to),
      label: "Open logs in Grafana",
    };
  }
  if (e.source === "metric") {
    const metric = (e.raw as { metric?: string })?.metric ?? "error_rate";
    const expr = (METRIC_EXPR[metric] ?? METRIC_EXPR.error_rate)(e.service);
    return { href: explore(shop, { datasource: PROM, expr }, from, to), label: "Open in Grafana" };
  }
  if (e.source === "alert") {
    return null; // Prometheus alerts: see the incident's own alert list
  }
  return null;
}
