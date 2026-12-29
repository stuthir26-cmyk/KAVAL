// Read-only observability adapters for live clusters (Prometheus, Jaeger, Loki,
// OpenSearch, and Kubernetes or Docker events). Never mutates cluster state.
// Off unless env vars (PROM_URL, JAEGER_URL, LOKI_URL, OPENSEARCH_URL) are set,
// so Vercel builds and replay mode remain unaffected.

import { markSettled } from "../changes";
import { execFile } from "node:child_process";
import { kubectl, serviceOfObject } from "../live/k8s";
import { recentChanges, recentEvents, watcherSeries, watcherStatus } from "../live/watcher";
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

/** Atlas Travel (deploy/atlas): who calls whom. scripts/test-live.ts checks it against the manifests. */
export const ATLAS_CALLS: CallGraph = {
  storefront: ["pricing", "quote", "checkout", "claims", "policy"],
  quote: ["pricing", "database"],
  pricing: ["risk"],
  checkout: ["policy", "customer", "quote", "payment", "notification"],
  payment: ["fraud"],
  policy: ["documents", "database"],
  claims: ["policy", "notification", "database"],
  risk: [],
  customer: [],
  fraud: [],
  documents: [],
  notification: [],
  database: [],
};

/** Night Shift (deploy/nightshift), checked against its manifests in the same way. */
export const NIGHTSHIFT_CALLS: CallGraph = {
  boxoffice: ["seats", "booking"],
  booking: ["seats", "payment", "tickets"],
  seats: ["database"],
  tickets: ["database"],
  payment: [],
  database: [],
};

export type Stack = "boutique" | "otel" | "atlas" | "nightshift";

/** The application this Kaval watches (KAVAL_STACK). */
export function configuredStack(): Stack {
  const s = process.env.KAVAL_STACK;
  return s === "boutique" || s === "atlas" || s === "nightshift" ? s : "otel";
}

export interface LiveSourceOptions {
  endMs?: number;
  stepSeconds?: number;
  points?: number;
  stack?: Stack;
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

function defaultStack(stack: Stack = "boutique"): {
  services: string[];
  topology: CallGraph;
  label: string;
} {
  if (stack === "atlas") {
    return { services: Object.keys(ATLAS_CALLS), topology: structuredClone(ATLAS_CALLS), label: "Atlas Travel" };
  }
  if (stack === "nightshift") {
    return { services: Object.keys(NIGHTSHIFT_CALLS), topology: structuredClone(NIGHTSHIFT_CALLS), label: "Night Shift" };
  }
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

/**
 * One PromQL query per metric that returns a series per service (problem 8: fetch each
 * metric for all services at once). Each metric has candidates for the names different
 * exporters use (problem 5); the first candidate that returns data wins.
 * Every result is keyed by its single grouping label, matched exactly (problem 7).
 */
/** How far back each rate looks. Shorter reacts faster, but needs steady traffic and frequent scrapes. */
export const rateWindow = () => (/^\d{1,3}[sm]$/.test(process.env.KAVAL_RATE_WINDOW ?? "") ? process.env.KAVAL_RATE_WINDOW! : "1m");

export function promBatchQueries(stack: Stack, ns: string, w = rateWindow()): Record<MetricName, string[]> {
  const calls = "traces_span_metrics_calls_total";
  const all = `sum by (service_name) (rate(${calls}[${w}]))`;
  const errs = `sum by (service_name) (rate(${calls}{status_code="STATUS_CODE_ERROR"}[${w}]))`;
  const compose = stack === "otel" ? "container_label_com_docker_compose_service" : "";
  return {
    // Problem 1: a service with traffic but no error series reports 0, not "no data".
    error_rate: [`(${errs} or (${all} * 0)) / clamp_min(${all}, 1e-9)`],
    p95_ms: [`histogram_quantile(0.95, sum by (service_name, le) (rate(traces_span_metrics_duration_milliseconds_bucket[${w}])))`],
    restarts: [
      `max by (k8s_container_name) (k8s_container_restarts{k8s_namespace_name="${ns}"})`,
      `sum by (container) (kube_pod_container_status_restarts_total{namespace="${ns}"})`,
    ],
    cpu: [
      `sum by (k8s_container_name) (rate(container_cpu_time_seconds_total{k8s_namespace_name="${ns}"}[${w}]))`,
      `sum by (k8s_container_name) (container_cpu_usage{k8s_namespace_name="${ns}"})`,
      `sum by (container) (rate(container_cpu_usage_seconds_total{namespace="${ns}",container!=""}[${w}]))`,
      ...(compose ? [`sum by (${compose}) (rate(container_cpu_usage_seconds_total[${w}]))`] : []),
    ],
    mem_mb: [
      `sum by (k8s_container_name) (container_memory_working_set_bytes{k8s_namespace_name="${ns}"}) / 1048576`,
      `sum by (container) (container_memory_working_set_bytes{namespace="${ns}",container!=""}) / 1048576`,
      ...(compose ? [`sum by (${compose}) (container_memory_working_set_bytes) / 1048576`] : []),
    ],
    available: [
      `max by (k8s_deployment_name) (k8s_deployment_available{k8s_namespace_name="${ns}"})`,
      `max by (deployment) (kube_deployment_status_replicas_available{namespace="${ns}"})`,
    ],
  };
}

async function fetchJson<T>(url: string, init: RequestInit | undefined, timeoutMs: number): Promise<T> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

type PromMatrix = { metric: Record<string, string>; values: [number, string][] }[];

async function promRange(promUrl: string, query: string, startMs: number, endMs: number, stepS: number, timeoutMs: number): Promise<PromMatrix> {
  const base = promUrl.replace(/\/+$/, "");
  const url = `${base}/api/v1/query_range?query=${encodeURIComponent(query)}&start=${startMs / 1000}&end=${endMs / 1000 - stepS}&step=${stepS}`;
  const j = await fetchJson<{ data?: { result?: PromMatrix } }>(url, undefined, timeoutMs);
  return j.data?.result ?? [];
}

/** Puts Prometheus samples onto Kaval's fixed grid of `points` steps. */
export function toGrid(values: [number, string][], startMs: number, stepS: number, points: number): (number | null)[] {
  const out: (number | null)[] = Array(points).fill(null);
  for (const [ts, raw] of values) {
    const idx = Math.round((ts * 1000 - startMs) / 1000 / stepS);
    if (idx >= 0 && idx < points) {
      const n = Number(raw);
      out[idx] = Number.isFinite(n) ? +n.toFixed(4) : null;
    }
  }
  return out;
}

/** Splits a per-service matrix into series, keyed by exact service name. Unknown labels are dropped. */
export function splitByService(m: PromMatrix, services: string[]): Map<string, [number, string][]> {
  const out = new Map<string, [number, string][]>();
  for (const s of m) {
    const label = Object.values(s.metric).find((v) => serviceOfObject(v, services));
    const svc = label ? serviceOfObject(label, services) : null;
    if (svc && !out.has(svc)) out.set(svc, s.values);
  }
  return out;
}

function classifyLevel(line: string): LogLine["level"] {
  if (/error|exception|fatal|panic|refused|oom/i.test(line)) return "ERROR";
  if (/warn|timeout|slow|retry/i.test(line)) return "WARN";
  return "INFO";
}

/** Exact service match (problem 7): "valkey-cart-5d9c-x2k4q" is valkey-cart, never cart. */
export function matchService(raw: string | undefined, services: string[]): string {
  if (!raw) return "unknown";
  return serviceOfObject(raw, services) ?? raw;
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
  stack: Stack,
  namespace: string,
  timeoutMs: number,
) {
  const queries = promBatchQueries(stack, namespace);
  for (const svc of t.services) t.metrics[svc] = {};
  await Promise.all(
    (Object.keys(queries) as MetricName[]).map(async (metric) => {
      let lastErr = "";
      for (const q of queries[metric]) {
        try {
          const bySvc = splitByService(await promRange(promUrl, q, startMs, endMs, t.step_s, timeoutMs), t.services);
          if (!bySvc.size) continue;
          for (const [svc, values] of bySvc) t.metrics[svc]![metric] = toGrid(values, startMs, t.step_s, t.points) as number[];
          return;
        } catch (e) {
          lastErr = (e as Error).message;
        }
      }
      // "available" and "restarts" also come from Kaval's own cluster watcher; only note real errors.
      if (lastErr) t.missing.push({ source: "metric", reason: `${metric}: ${lastErr}` });
    }),
  );

  // Firing alerts from Prometheus ALERTS series.
  try {
    const m = await promRange(promUrl, 'ALERTS{alertstate="firing"}', startMs, endMs + t.step_s * 1000, t.step_s, timeoutMs);
    for (const s of m) {
      const svc = matchService(s.metric.service_name ?? s.metric.service ?? s.metric.k8s_deployment_name ?? s.metric.deployment, t.services);
      const first = s.values[0];
      if (!first) continue;
      t.alerts.push({
        ts: new Date(first[0] * 1000).toISOString(),
        name: s.metric.alertname ?? "PrometheusAlert",
        service: svc,
        severity: s.metric.severity === "critical" ? "critical" : "warning",
      } satisfies FiredAlert);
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

/**
 * One line of `kubectl logs --prefix --timestamps` -> LogLine, or null when it is not from a
 * known service. Atlas writes JSON; anything else (the database) is kept as plain text.
 */
export function parsePodLog(line: string, services: string[]): LogLine | null {
  const m = line.match(/^\[pod\/([^/\]]+)\/[^\]]+\] (\S+) (.*)$/);
  const service = m && serviceOfObject(m[1], services);
  if (!m || !service || !Number.isFinite(Date.parse(m[2])) || !m[3].trim()) return null;
  let msg = m[3];
  let level = classifyLevel(msg);
  let trace: string | undefined;
  try {
    const j = JSON.parse(msg) as { level?: string; msg?: string; ref?: string; trace_id?: string };
    if (typeof j.msg === "string") {
      msg = j.msg + (j.ref ? ` (${j.ref})` : "");
      level = j.level === "error" ? "ERROR" : j.level === "warn" ? "WARN" : "INFO";
      if (/^[0-9a-f]{32}$/.test(j.trace_id ?? "")) trace = j.trace_id;
    }
  } catch {
    /* plain text */
  }
  return { ts: new Date(m[2]).toISOString(), service, level, msg: msg.slice(0, 400), ...(trace ? { trace_id: trace } : {}) };
}

/** Logs straight from the cluster, for apps without a log store. Only pods that still exist. */
async function collectPodLogs(t: Telemetry, startMs: number, endMs: number, namespace: string) {
  const out = await kubectl(
    ["logs", "-n", namespace, "-l", "app", "--prefix", "--timestamps", "--tail=600", `--since-time=${new Date(startMs).toISOString()}`, "--max-log-requests=40", "--ignore-errors"],
    15000,
  );
  for (const raw of out.split("\n")) {
    const line = parsePodLog(raw, t.services);
    if (line && Date.parse(line.ts) <= endMs) t.logs.push(line);
  }
}

type OsSource = Record<string, unknown>;

function pick(o: OsSource | undefined, ...paths: string[]): string | undefined {
  for (const p of paths) {
    // Try the dotted key as written ("service.name"), then as a nested path.
    let v: unknown = o?.[p];
    if (v === undefined) v = p.split(".").reduce<unknown>((x, k) => (x && typeof x === "object" ? (x as OsSource)[k] : undefined), o);
    if (v !== undefined && v !== null && v !== "") return typeof v === "string" ? v : JSON.stringify(v);
  }
  return undefined;
}

/**
 * One OpenSearch hit -> LogLine. Accepts the shop's field names (problem 4): the OTel
 * collector's OpenSearch exporter writes body, severity.text and resource["service.name"],
 * older setups write Body, SeverityText and Resource. Returns null when there is no text.
 */
export function parseOpenSearchHit(src: OsSource, services: string[], fallbackTs: string): LogLine | null {
  const msg = (pick(src, "body", "Body", "message", "log", "msg") ?? "").slice(0, 400);
  if (!msg) return null;
  const resource = (src.resource ?? src.Resource) as OsSource | undefined;
  const rawSvc =
    pick(resource, "service.name", "k8s.deployment.name", "k8s.container.name") ??
    pick(src, "resource.attributes.service.name", "service.name", "serviceName", "service");
  const severity = pick(src, "severity.text", "severityText", "SeverityText", "severity_text", "level", "severity") ?? "";
  const ts = pick(src, "@timestamp", "time", "timestamp", "observedTimestamp", "ObservedTimestamp") ?? fallbackTs;
  const trace = pick(src, "traceId", "TraceId", "trace_id", "traceID");
  const lvl = /^(error|fatal|critical)/i.test(severity) ? "ERROR" : /^warn/i.test(severity) ? "WARN" : classifyLevel(msg);
  const parsed = Date.parse(ts);
  return {
    ts: new Date(Number.isFinite(parsed) ? parsed : Date.parse(fallbackTs)).toISOString(),
    service: matchService(rawSvc, services),
    level: lvl,
    msg,
    ...(trace && /^[0-9a-f]{16,32}$/i.test(trace) ? { trace_id: trace.toLowerCase() } : {}),
  };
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
    size: 2000,
    sort: [{ "@timestamp": { order: "desc" } }],
    query: { range: { "@timestamp": { gte: new Date(startMs).toISOString(), lte: new Date(endMs).toISOString() } } },
  };
  const j = await fetchJson<{ hits?: { hits?: { _source?: OsSource }[] } }>(
    `${base}/${encodeURIComponent(index)}/_search`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
    timeoutMs,
  );
  const fallback = new Date(startMs).toISOString();
  for (const hit of j.hits?.hits ?? []) {
    const line = hit._source && parseOpenSearchHit(hit._source, t.services, fallback);
    if (line) t.logs.push(line);
  }
}

type JaegerTrace = {
  traceID: string;
  spans: {
    spanID: string;
    operationName: string;
    startTime: number;
    duration: number;
    references: { refType?: string; spanID: string }[];
    processID: string;
    tags: { key: string; value: unknown }[];
  }[];
  processes: Record<string, { serviceName: string }>;
};

export function jaegerSpans(traces: JaegerTrace[], services: string[], fallbackSvc: string): Span[] {
  const out: Span[] = [];
  for (const tr of traces) {
    for (const sp of tr.spans) {
      const err = sp.tags.some(
        (x) => (x.key === "error" && (x.value === true || x.value === "true")) || (x.key === "otel.status_code" && x.value === "ERROR"),
      );
      out.push({
        trace_id: tr.traceID,
        span_id: sp.spanID,
        parent: (sp.references.find((r) => r.refType !== "FOLLOWS_FROM") ?? sp.references[0])?.spanID,
        service: matchService(tr.processes[sp.processID]?.serviceName ?? fallbackSvc, services),
        op: sp.operationName,
        ts: new Date(sp.startTime / 1000).toISOString(),
        duration_ms: Math.round(sp.duration / 1000),
        status: err ? "ERROR" : "OK",
      });
    }
  }
  return out;
}

async function collectJaeger(
  jaegerUrl: string,
  t: Telemetry,
  startMs: number,
  endMs: number,
  timeoutMs: number,
) {
  const base = jaegerUrl.replace(/\/+$/, "");
  const errTag = encodeURIComponent(JSON.stringify({ error: "true" }));
  const seen = new Set<string>();
  const results = await Promise.allSettled(
    t.services.flatMap((s) => [
      fetchJson<{ data?: JaegerTrace[] }>(`${base}/api/traces?service=${encodeURIComponent(s)}&start=${startMs}000&end=${endMs}000&limit=5`, undefined, timeoutMs).then((j) => ({ s, j })),
      fetchJson<{ data?: JaegerTrace[] }>(`${base}/api/traces?service=${encodeURIComponent(s)}&start=${startMs}000&end=${endMs}000&limit=5&tags=${errTag}`, undefined, timeoutMs).then((j) => ({ s, j })),
    ]),
  );
  let failed = 0;
  for (const r of results) {
    if (r.status === "rejected") {
      failed++;
      continue;
    }
    const fresh = (r.value.j.data ?? []).filter((tr) => !seen.has(tr.traceID) && seen.add(tr.traceID));
    t.spans.push(...jaegerSpans(fresh, t.services, r.value.s));
  }
  if (failed === results.length && results.length) throw new Error("all trace queries failed");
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
 * Collect a read-only telemetry window from configured live sources: 40 points, of which the
 * first 24 are the normal baseline. That is 10 minutes at the usual 15 s per point, or
 * 3 min 20 s with KAVAL_STEP_S=5.
 * Any unconfigured or failing source is logged under `telemetry.missing`.
 */
export async function collectLiveTelemetry(
  opts: LiveSourceOptions = {},
): Promise<Telemetry> {
  const stack = opts.stack ?? "boutique";
  const defaults = defaultStack(stack);
  const step_s = opts.stepSeconds ?? (Number(process.env.KAVAL_STEP_S) || 15);
  const points = opts.points ?? 40;
  const endMs = opts.endMs ?? Date.now();
  const startMs = endMs - points * step_s * 1000;
  const timeoutMs = opts.timeoutMs ?? 8000;
  const namespace = opts.namespace ?? process.env.KAVAL_NAMESPACE ?? (stack === "otel" ? "otel-demo" : stack === "boutique" ? "default" : stack);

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
    await collectPrometheus(promUrl, t, startMs, endMs, stack, namespace, timeoutMs);
  }

  const podLogs = process.env.KAVAL_POD_LOGS === "true";
  if (podLogs) {
    try {
      await collectPodLogs(t, startMs, endMs, namespace);
    } catch (e) {
      t.missing.push({ source: "log", reason: `kubectl logs: ${(e as Error).message.slice(0, 120)}` });
    }
  }
  if (!podLogs && !lokiUrl && !opensearchUrl) {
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

  // Kaval's own cluster watcher (live mode in the cluster): change records with old and new
  // values, pod states, and ready copies / restarts when Prometheus has none.
  if (watcherStatus().running) {
    // Changes from up to 30 minutes before the window, so a change just before it still counts.
    // Kaval's own approved fixes are left out, so the next investigation never suspects them,
    // but only after they have been used to see which changes are already reversed.
    // Marking needs everything the watcher remembers: a list that starts with a rollback would
    // take the bad release for the normal one, and refuse to undo it when it comes back.
    const since = startMs - 30 * 60 * 1000;
    t.changes.push(...markSettled(recentChanges(0, endMs)).filter((c) => Date.parse(c.ts) >= since && !c.by_kaval && t.services.includes(c.service)));
    t.changes_marked = true;
    t.events.push(...recentEvents(startMs, endMs).filter((e) => t.services.includes(e.service)));
    for (const svc of t.services) {
      for (const metric of ["available", "restarts"] as const) {
        if (t.metrics[svc]?.[metric]?.some((v) => v !== null)) continue;
        const series = watcherSeries(svc, metric, startMs, step_s, points);
        if (series) (t.metrics[svc] ??= {})[metric] = series as number[];
      }
    }
    t.events.sort((a, b) => a.ts.localeCompare(b.ts));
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
