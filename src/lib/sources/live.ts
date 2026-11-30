// Read-only observability adapters for live clusters (Prometheus, Jaeger, Loki,
// OpenSearch, and Kubernetes or Docker events). Never mutates cluster state.
// Off unless env vars (PROM_URL, JAEGER_URL, LOKI_URL, OPENSEARCH_URL) are set,
// so Vercel builds and replay mode remain unaffected.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { CALLS, SERVICES, type CallGraph } from "../topology";
import type {
  FiredAlert,
  K8sEvent,
  LogLine,
  MetricName,
  Span,
  Telemetry,
} from "../types";

const exec = promisify(execFile);

export const OTEL_SERVICES = [
  "frontend-proxy",
  "frontend",
  "checkout",
  "cart",
  "valkey-cart",
  "product-catalog",
  "currency",
  "payment",
  "shipping",
  "quote",
  "email",
  "recommendation",
  "ad",
  "image-provider",
  "kafka",
  "accounting",
  "fraud-detection",
] as const;

export const OTEL_CALLS: CallGraph = {
  "frontend-proxy": ["frontend", "image-provider"],
  frontend: [
    "product-catalog",
    "currency",
    "cart",
    "recommendation",
    "shipping",
    "checkout",
    "ad",
  ],
  checkout: [
    "product-catalog",
    "currency",
    "cart",
    "shipping",
    "email",
    "payment",
    "kafka",
  ],
  cart: ["valkey-cart"],
  recommendation: ["product-catalog"],
  shipping: ["quote"],
  accounting: ["kafka"],
  "fraud-detection": ["kafka"],
  "valkey-cart": [],
  "product-catalog": [],
  currency: [],
  payment: [],
  quote: [],
  email: [],
  ad: [],
  "image-provider": [],
  kafka: [],
};

export interface LiveSourceOptions {
  endMs?: number;
  stepSeconds?: number;
  points?: number;
  stack?: "boutique" | "otel";
  services?: string[];
  topology?: CallGraph;
  namespace?: string;
  sourceLabel?: string;
  promUrl?: string;
  lokiUrl?: string;
  opensearchUrl?: string;
  jaegerUrl?: string;
  includeK8sEvents?: boolean;
  includeDockerEvents?: boolean;
  timeoutMs?: number;
}

export function liveSourceStatus(env: Record<string, string | undefined> = process.env) {
  const prom = Boolean(env.PROM_URL);
  const loki = Boolean(env.LOKI_URL);
  const opensearch = Boolean(env.OPENSEARCH_URL);
  const jaeger = Boolean(env.JAEGER_URL);
  return {
    configured: prom || loki || opensearch || jaeger,
    prom,
    loki,
    opensearch,
    jaeger,
    k8s: env.KAVAL_K8S_EVENTS !== "false",
    docker: env.KAVAL_DOCKER_EVENTS === "true",
  };
}

export function liveSourceConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return liveSourceStatus(env).configured;
}

function defaultStack(stack: "boutique" | "otel" = "boutique"): {
  services: string[];
  topology: CallGraph;
  label: string;
} {
  if (stack === "otel") {
    return {
      services: [...OTEL_SERVICES],
      topology: structuredClone(OTEL_CALLS),
      label: "OpenTelemetry Demo",
    };
  }
  return {
    services: [...SERVICES],
    topology: structuredClone(CALLS),
    label: "Online Boutique",
  };
}

type PromQueries = Record<MetricName, (svc: string) => string>;

function promQueries(stack: "boutique" | "otel"): PromQueries {
  // OTel spanmetrics & cAdvisor/kube-state-metrics naming; supports both spanmetrics_calls_total
  // (OTel Collector >=0.95) and traces_span_metrics_calls_total (legacy).
  const containerMatch =
    stack === "otel"
      ? (s: string) => `container_label_com_docker_compose_service="${s}"`
      : (s: string) => `pod=~"${s}-.*",container!=""`;

  return {
    error_rate: (s) =>
      `sum(rate(traces_span_metrics_calls_total{service_name="${s}",status_code="STATUS_CODE_ERROR"}[1m])) / clamp_min(sum(rate(traces_span_metrics_calls_total{service_name="${s}"}[1m])), 1e-9)`,
    p95_ms: (s) =>
      `histogram_quantile(0.95, sum by (le) (rate(traces_span_metrics_duration_milliseconds_bucket{service_name="${s}"}[1m])))`,
    restarts: (s) =>
      `sum(kube_pod_container_status_restarts_total{pod=~"${s}-.*"})`,
    cpu: (s) =>
      `sum(rate(container_cpu_usage_seconds_total{${containerMatch(s)}}[1m]))`,
    mem_mb: (s) =>
      `sum(container_memory_working_set_bytes{${containerMatch(s)}}) / 1048576`,
  };
}

async function fetchJson<T>(url: string, init: RequestInit | undefined, timeoutMs: number): Promise<T> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

async function queryPromRange(
  promUrl: string,
  query: string,
  startMs: number,
  endMs: number,
  stepS: number,
  points: number,
  timeoutMs: number,
): Promise<(number | null)[]> {
  const base = promUrl.replace(/\/+$/, "");
  const url = `${base}/api/v1/query_range?query=${encodeURIComponent(query)}&start=${startMs / 1000}&end=${endMs / 1000 - stepS}&step=${stepS}`;
  const j = await fetchJson<{ data?: { result?: { values?: [number, string][] }[] } }>(
    url,
    undefined,
    timeoutMs,
  );
  const vals = j.data?.result?.[0]?.values ?? [];
  const out: (number | null)[] = Array(points).fill(null);
  for (const [ts, raw] of vals) {
    const idx = Math.round((ts * 1000 - startMs) / 1000 / stepS);
    if (idx >= 0 && idx < points) {
      const n = Number(raw);
      out[idx] = Number.isFinite(n) ? +n.toFixed(4) : null;
    }
  }
  return out;
}

function classifyLevel(line: string): LogLine["level"] {
  if (/error|exception|fatal|panic|refused|oom/i.test(line)) return "ERROR";
  if (/warn|timeout|slow|retry/i.test(line)) return "WARN";
  return "INFO";
}

function matchService(raw: string | undefined, services: string[]): string {
  if (!raw) return "unknown";
  const exact = services.find((s) => s === raw);
  if (exact) return exact;
  return services.find((s) => raw.startsWith(s) || raw.includes(s)) ?? raw;
}

/** Merge parent -> child relationships seen in trace spans into a base topology. */
export function inferTopologyFromSpans(
  spans: Span[],
  services: string[],
  base: CallGraph = {},
): CallGraph {
  const graph: CallGraph = {};
  for (const s of services) graph[s] = [...(base[s] ?? [])];
  const byId = new Map(spans.map((sp) => [sp.span_id, sp]));
  for (const sp of spans) {
    if (!sp.parent) continue;
    const parent = byId.get(sp.parent);
    if (!parent || parent.service === sp.service) continue;
    graph[parent.service] ??= [];
    if (!graph[parent.service].includes(sp.service)) {
      graph[parent.service].push(sp.service);
    }
  }
  return graph;
}

async function collectPrometheus(
  promUrl: string,
  t: Telemetry,
  startMs: number,
  endMs: number,
  stack: "boutique" | "otel",
  timeoutMs: number,
) {
  const queries = promQueries(stack);
  for (const svc of t.services) {
    t.metrics[svc] = {};
    for (const metric of Object.keys(queries) as MetricName[]) {
      try {
        t.metrics[svc]![metric] = (await queryPromRange(
          promUrl,
          queries[metric](svc),
          startMs,
          endMs,
          t.step_s,
          t.points,
          timeoutMs,
        )) as number[];
      } catch (e) {
        t.missing.push({
          source: "metric",
          service: svc,
          reason: `${metric}: ${(e as Error).message}`,
        });
      }
    }
  }

  // Firing alerts from Prometheus ALERTS series.
  try {
    const base = promUrl.replace(/\/+$/, "");
    const url = `${base}/api/v1/query_range?query=${encodeURIComponent('ALERTS{alertstate="firing"}')}&start=${startMs / 1000}&end=${endMs / 1000}&step=60`;
    const j = await fetchJson<{
      data?: { result?: { metric: Record<string, string>; values: [number, string][] }[] };
    }>(url, undefined, timeoutMs);
    for (const s of j.data?.result ?? []) {
      const svc = matchService(s.metric.service ?? s.metric.app ?? s.metric.job, t.services);
      for (const [ts] of s.values) {
        t.alerts.push({
          ts: new Date(ts * 1000).toISOString(),
          name: s.metric.alertname ?? "PrometheusAlert",
          service: svc,
          severity: s.metric.severity === "critical" ? "critical" : "warning",
        } satisfies FiredAlert);
      }
    }
  } catch (e) {
    t.missing.push({ source: "alert", reason: `alerts: ${(e as Error).message}` });
  }
}

async function collectLoki(
  lokiUrl: string,
  t: Telemetry,
  startMs: number,
  endMs: number,
  namespace: string,
  timeoutMs: number,
) {
  const base = lokiUrl.replace(/\/+$/, "");
  const q = encodeURIComponent(
    `{namespace="${namespace}"} |~ "(?i)error|warn|exception|timeout|refused"`,
  );
  const url = `${base}/loki/api/v1/query_range?query=${q}&start=${startMs}000000&end=${endMs}000000&limit=2000`;
  const j = await fetchJson<{
    data?: { result?: { stream: Record<string, string>; values: [string, string][] }[] };
  }>(url, undefined, timeoutMs);

  for (const st of j.data?.result ?? []) {
    const service = matchService(
      st.stream.app ?? st.stream.service_name ?? st.stream.container,
      t.services,
    );
    for (const [ns, line] of st.values) {
      t.logs.push({
        ts: new Date(Number(ns.slice(0, -6))).toISOString(),
        service,
        level: classifyLevel(line),
        msg: line.slice(0, 400),
      });
    }
  }
}

async function collectOpenSearch(
  osUrl: string,
  t: Telemetry,
  startMs: number,
  endMs: number,
  timeoutMs: number,
) {
  const base = osUrl.replace(/\/+$/, "");
  const index = process.env.OPENSEARCH_INDEX || "otel*";
  const body = {
    size: 500,
    sort: [{ "@timestamp": { order: "asc" } }],
    query: {
      bool: {
        must: [
          {
            range: {
              "@timestamp": {
                gte: new Date(startMs).toISOString(),
                lte: new Date(endMs).toISOString(),
              },
            },
          },
          {
            query_string: {
              query: "ERROR OR WARN OR exception OR timeout OR refused",
            },
          },
        ],
      },
    },
  };
  const j = await fetchJson<{
    hits?: {
      hits?: {
        _source?: {
          "@timestamp"?: string;
          ObservedTimestamp?: string;
          SeverityText?: string;
          Body?: string;
          message?: string;
          Resource?: { "service.name"?: string };
          service?: string;
        };
      }[];
    };
  }>(
    `${base}/${encodeURIComponent(index)}/_search`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
    timeoutMs,
  );

  for (const hit of j.hits?.hits ?? []) {
    const src = hit._source;
    if (!src) continue;
    const msg = String(src.Body ?? src.message ?? "").slice(0, 400);
    if (!msg) continue;
    const service = matchService(
      src.Resource?.["service.name"] ?? src.service,
      t.services,
    );
    const ts = src["@timestamp"] ?? src.ObservedTimestamp ?? new Date(startMs).toISOString();
    t.logs.push({
      ts: new Date(ts).toISOString(),
      service,
      level: classifyLevel(`${src.SeverityText ?? ""} ${msg}`),
      msg,
    });
  }
}

async function collectJaeger(
  jaegerUrl: string,
  t: Telemetry,
  startMs: number,
  endMs: number,
  timeoutMs: number,
) {
  const base = jaegerUrl.replace(/\/+$/, "");
  for (const s of t.services) {
    const url = `${base}/api/traces?service=${encodeURIComponent(s)}&start=${startMs}000&end=${endMs}000&limit=5`;
    const j = await fetchJson<{
      data?: {
        traceID: string;
        spans: {
          spanID: string;
          operationName: string;
          startTime: number;
          duration: number;
          references: { spanID: string }[];
          processID: string;
          tags: { key: string; value: unknown }[];
        }[];
        processes: Record<string, { serviceName: string }>;
      }[];
    }>(url, undefined, timeoutMs);

    for (const tr of j.data ?? []) {
      for (const sp of tr.spans) {
        t.spans.push({
          trace_id: tr.traceID,
          span_id: sp.spanID,
          parent: sp.references[0]?.spanID,
          service: tr.processes[sp.processID]?.serviceName ?? s,
          op: sp.operationName,
          ts: new Date(sp.startTime / 1000).toISOString(),
          duration_ms: Math.round(sp.duration / 1000),
          status: sp.tags.some((x) => x.key === "error" && x.value === true)
            ? "ERROR"
            : "OK",
        } satisfies Span);
      }
    }
  }
}

async function collectK8sEvents(
  t: Telemetry,
  startMs: number,
  endMs: number,
  namespace: string,
) {
  const { stdout } = await exec(
    "kubectl",
    ["get", "events", "-n", namespace, "-o", "json"],
    { encoding: "utf8", timeout: 8000 },
  );
  const ev = JSON.parse(stdout) as {
    items?: {
      lastTimestamp?: string;
      eventTime?: string;
      involvedObject: { kind: string; name: string };
      reason: string;
      message: string;
    }[];
  };
  for (const e of ev.items ?? []) {
    const rawTs = e.lastTimestamp ?? e.eventTime;
    if (!rawTs) continue;
    const ts = Date.parse(rawTs);
    if (!Number.isFinite(ts) || ts < startMs || ts > endMs) continue;
    const service = matchService(e.involvedObject.name, t.services);
    t.events.push({
      ts: new Date(ts).toISOString(),
      object: `${e.involvedObject.kind.toLowerCase()}/${e.involvedObject.name}`,
      service,
      reason: e.reason,
      message: e.message.slice(0, 300),
    } satisfies K8sEvent);
  }
}

async function collectDockerEvents(
  t: Telemetry,
  startMs: number,
  endMs: number,
) {
  const { stdout } = await exec(
    "docker",
    [
      "events",
      "--since",
      new Date(startMs).toISOString(),
      "--until",
      new Date(endMs).toISOString(),
      "--filter",
      "type=container",
      "--format",
      "{{json .}}",
    ],
    { encoding: "utf8", timeout: 8000 },
  );
  for (const line of stdout.trim().split("\n").filter(Boolean)) {
    const ev = JSON.parse(line) as {
      Action?: string;
      timeNano?: number;
      time?: number;
      Actor?: { Attributes?: Record<string, string> };
    };
    const attrs = ev.Actor?.Attributes ?? {};
    const name = attrs["com.docker.compose.service"] ?? attrs.name ?? "unknown";
    const service = matchService(name, t.services);
    const ms = ev.timeNano ? Math.round(ev.timeNano / 1e6) : (ev.time ?? 0) * 1000;
    const reason =
      ev.Action === "oom"
        ? "OOMKilled"
        : ev.Action === "die" || ev.Action === "kill"
          ? "Killing"
          : ev.Action ?? "ContainerEvent";
    t.events.push({
      ts: new Date(ms || startMs).toISOString(),
      object: `container/${name}`,
      service,
      reason,
      message: `Docker container ${ev.Action ?? "event"} on ${name}`,
    });
  }
}

/**
 * Collect a read-only 15-minute telemetry window from configured live sources.
 * Any unconfigured or failing source is logged under `telemetry.missing`.
 */
export async function collectLiveTelemetry(
  opts: LiveSourceOptions = {},
): Promise<Telemetry> {
  const stack = opts.stack ?? "boutique";
  const defaults = defaultStack(stack);
  const step_s = opts.stepSeconds ?? 15;
  const points = opts.points ?? 60;
  const endMs = opts.endMs ?? Date.now();
  const startMs = endMs - points * step_s * 1000;
  const timeoutMs = opts.timeoutMs ?? 8000;
  const namespace = opts.namespace ?? process.env.KAVAL_NAMESPACE ?? "default";

  const services = opts.services?.length ? [...opts.services] : defaults.services;
  const baseTopology = opts.topology ?? defaults.topology;

  const promUrl = opts.promUrl ?? process.env.PROM_URL;
  const lokiUrl = opts.lokiUrl ?? process.env.LOKI_URL;
  const opensearchUrl = opts.opensearchUrl ?? process.env.OPENSEARCH_URL;
  const jaegerUrl = opts.jaegerUrl ?? process.env.JAEGER_URL;

  const t: Telemetry = {
    start: new Date(startMs).toISOString(),
    step_s,
    points,
    services,
    topology: baseTopology,
    source: opts.sourceLabel ?? `live: ${defaults.label}`,
    metrics: {},
    logs: [],
    spans: [],
    events: [],
    changes: [],
    alerts: [],
    missing: [],
  };

  if (!promUrl) {
    t.missing.push({ source: "metric", reason: "PROM_URL not set" });
  } else {
    await collectPrometheus(promUrl, t, startMs, endMs, stack, timeoutMs);
  }

  if (!lokiUrl && !opensearchUrl) {
    t.missing.push({
      source: "log",
      reason: "LOKI_URL and OPENSEARCH_URL not set",
    });
  } else {
    if (lokiUrl) {
      try {
        await collectLoki(lokiUrl, t, startMs, endMs, namespace, timeoutMs);
      } catch (e) {
        t.missing.push({ source: "log", reason: `loki: ${(e as Error).message}` });
      }
    }
    if (opensearchUrl) {
      try {
        await collectOpenSearch(opensearchUrl, t, startMs, endMs, timeoutMs);
      } catch (e) {
        t.missing.push({
          source: "log",
          reason: `opensearch: ${(e as Error).message}`,
        });
      }
    }
    t.logs.sort((a, b) => a.ts.localeCompare(b.ts));
  }

  if (!jaegerUrl) {
    t.missing.push({ source: "trace", reason: "JAEGER_URL not set" });
  } else {
    try {
      await collectJaeger(jaegerUrl, t, startMs, endMs, timeoutMs);
      if (t.spans.length) {
        t.topology = inferTopologyFromSpans(t.spans, t.services, baseTopology);
      }
    } catch (e) {
      t.missing.push({ source: "trace", reason: `jaeger: ${(e as Error).message}` });
    }
  }

  if (opts.includeK8sEvents ?? process.env.KAVAL_K8S_EVENTS !== "false") {
    try {
      await collectK8sEvents(t, startMs, endMs, namespace);
    } catch (e) {
      t.missing.push({
        source: "event",
        reason: `kubectl: ${(e as Error).message.slice(0, 120)}`,
      });
    }
  }

  if (opts.includeDockerEvents ?? process.env.KAVAL_DOCKER_EVENTS === "true") {
    try {
      await collectDockerEvents(t, startMs, endMs);
    } catch (e) {
      t.missing.push({
        source: "event",
        reason: `docker: ${(e as Error).message.slice(0, 120)}`,
      });
    }
  }

  return t;
}
