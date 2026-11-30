// Stretch (P2): Read-only Google Cloud Observability adapter (Cloud Monitoring,
// Cloud Logging, and Cloud Trace) for GKE clusters. Off unless GCP_PROJECT_ID
// is set. Never mutates cloud resources.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { CALLS, SERVICES, type CallGraph } from "../topology";
import type { LogLine, Span, Telemetry } from "../types";

const exec = promisify(execFile);

export interface GcpSourceOptions {
  projectId?: string;
  accessToken?: string;
  endMs?: number;
  stepSeconds?: number;
  points?: number;
  services?: string[];
  topology?: CallGraph;
  namespace?: string;
  timeoutMs?: number;
}

export function gcpSourceConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return Boolean(env.GCP_PROJECT_ID);
}

async function resolveToken(explicit?: string): Promise<string> {
  const token = explicit ?? process.env.GCP_ACCESS_TOKEN;
  if (token) return token;
  const { stdout } = await exec("gcloud", ["auth", "print-access-token"], {
    encoding: "utf8",
    timeout: 5000,
  });
  const trimmed = stdout.trim();
  if (!trimmed) throw new Error("Empty access token from gcloud");
  return trimmed;
}

async function gcpFetch<T>(
  url: string,
  token: string,
  init: RequestInit | undefined,
  timeoutMs: number,
): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

/**
 * Collect a read-only 15-minute telemetry window from Google Cloud Monitoring,
 * Cloud Logging, and Cloud Trace. Missing or unauthenticated sources are noted
 * under `telemetry.missing`.
 */
export async function collectGcpTelemetry(
  opts: GcpSourceOptions = {},
): Promise<Telemetry> {
  const projectId = opts.projectId ?? process.env.GCP_PROJECT_ID;
  const step_s = opts.stepSeconds ?? 15;
  const points = opts.points ?? 60;
  const endMs = opts.endMs ?? Date.now();
  const startMs = endMs - points * step_s * 1000;
  const timeoutMs = opts.timeoutMs ?? 8000;
  const services = opts.services?.length ? [...opts.services] : [...SERVICES];

  const t: Telemetry = {
    start: new Date(startMs).toISOString(),
    step_s,
    points,
    services,
    topology: opts.topology ?? structuredClone(CALLS),
    source: projectId ? `live: gcp (${projectId})` : "live: gcp (unconfigured)",
    metrics: {},
    logs: [],
    spans: [],
    events: [],
    changes: [],
    alerts: [],
    missing: [],
  };

  if (!projectId) {
    t.missing.push(
      { source: "metric", reason: "GCP_PROJECT_ID not set" },
      { source: "log", reason: "GCP_PROJECT_ID not set" },
      { source: "trace", reason: "GCP_PROJECT_ID not set" },
    );
    return t;
  }

  let token: string;
  try {
    token = await resolveToken(opts.accessToken);
  } catch (e) {
    const reason = `GCP auth unavailable: ${(e as Error).message}`;
    t.missing.push(
      { source: "metric", reason },
      { source: "log", reason },
      { source: "trace", reason },
    );
    return t;
  }

  const startIso = new Date(startMs).toISOString();
  const endIso = new Date(endMs).toISOString();

  // 1. Cloud Monitoring (CPU usage & memory working set per container/pod)
  for (const svc of services) {
    t.metrics[svc] = {};
    try {
      const filter = `metric.type="kubernetes.io/container/cpu/core_usage_time" AND resource.labels.pod_name=starts_with("${svc}")`;
      const url = `https://monitoring.googleapis.com/v3/projects/${encodeURIComponent(projectId)}/timeSeries?filter=${encodeURIComponent(filter)}&interval.startTime=${encodeURIComponent(startIso)}&interval.endTime=${encodeURIComponent(endIso)}&aggregation.alignmentPeriod=${step_s}s&aggregation.perSeriesAligner=ALIGN_RATE`;
      const j = await gcpFetch<{
        timeSeries?: {
          points?: { interval: { endTime: string }; value: { doubleValue?: number } }[];
        }[];
      }>(url, token, undefined, timeoutMs);
      const series = Array(points).fill(null) as (number | null)[];
      for (const p of j.timeSeries?.[0]?.points ?? []) {
        const idx = Math.round((Date.parse(p.interval.endTime) - startMs) / 1000 / step_s);
        if (idx >= 0 && idx < points && typeof p.value.doubleValue === "number") {
          series[idx] = +p.value.doubleValue.toFixed(4);
        }
      }
      t.metrics[svc]!.cpu = series as number[];
    } catch (e) {
      t.missing.push({
        source: "metric",
        service: svc,
        reason: `cloud-monitoring: ${(e as Error).message}`,
      });
    }
  }

  // 2. Cloud Logging (WARN / ERROR entries)
  try {
    const nsFilter = opts.namespace ? `resource.labels.namespace_name="${opts.namespace}" AND ` : "";
    const j = await gcpFetch<{
      entries?: {
        timestamp?: string;
        severity?: string;
        textPayload?: string;
        jsonPayload?: Record<string, unknown>;
        resource?: { labels?: Record<string, string> };
      }[];
    }>(
      "https://logging.googleapis.com/v2/entries:list",
      token,
      {
        method: "POST",
        body: JSON.stringify({
          resourceNames: [`projects/${projectId}`],
          filter: `${nsFilter}severity>=WARNING AND timestamp>="${startIso}" AND timestamp<="${endIso}"`,
          orderBy: "timestamp asc",
          pageSize: 500,
        }),
      },
      timeoutMs,
    );
    for (const entry of j.entries ?? []) {
      const container = entry.resource?.labels?.container_name ?? entry.resource?.labels?.pod_name ?? "";
      const service = services.find((s) => container.includes(s)) ?? (container || "unknown");
      const msg = (
        entry.textPayload ??
        JSON.stringify(entry.jsonPayload ?? {})
      ).slice(0, 400);
      const level: LogLine["level"] =
        entry.severity === "ERROR" || entry.severity === "CRITICAL" ? "ERROR" : "WARN";
      if (msg) {
        t.logs.push({
          ts: entry.timestamp ?? startIso,
          service,
          level,
          msg,
        });
      }
    }
  } catch (e) {
    t.missing.push({ source: "log", reason: `cloud-logging: ${(e as Error).message}` });
  }

  // 3. Cloud Trace (recent traces)
  try {
    const url = `https://cloudtrace.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/traces?startTime=${encodeURIComponent(startIso)}&endTime=${encodeURIComponent(endIso)}&pageSize=25&view=COMPLETE`;
    const j = await gcpFetch<{
      traces?: {
        traceId: string;
        spans?: {
          spanId: string;
          parentSpanId?: string;
          name: string;
          startTime: string;
          endTime: string;
          labels?: Record<string, string>;
        }[];
      }[];
    }>(url, token, undefined, timeoutMs);
    for (const tr of j.traces ?? []) {
      for (const sp of tr.spans ?? []) {
        const svcLabel = sp.labels?.["g.co/gae/app/module"] ?? sp.labels?.["service.name"] ?? "";
        const service = services.find((s) => svcLabel.includes(s) || sp.name.includes(s)) ?? (svcLabel || "unknown");
        t.spans.push({
          trace_id: tr.traceId,
          span_id: sp.spanId,
          parent: sp.parentSpanId,
          service,
          op: sp.name,
          ts: sp.startTime,
          duration_ms: Math.max(0, Math.round(Date.parse(sp.endTime) - Date.parse(sp.startTime))),
          status: sp.labels?.["/http/status_code"]?.startsWith("5") || sp.labels?.error ? "ERROR" : "OK",
        } satisfies Span);
      }
    }
  } catch (e) {
    t.missing.push({ source: "trace", reason: `cloud-trace: ${(e as Error).message}` });
  }

  return t;
}
