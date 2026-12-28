import { analyse } from "./analysis";
import { graphOf } from "./topology";
import type { Telemetry } from "./types";

const signals = {
  p95_ms: "High latency",
  error_rate: "High errors",
  restarts: "Restarts",
  available: "Replicas",
  cpu: "High CPU",
  mem_mb: "High memory",
  absent: "No samples",
  down: "No replicas",
} as const;

// Send only the numeric time series and topology needed by the replay.
// Verdict, raw telemetry, change details and scenario truth stay out of this payload.
export function serviceMap(t: Telemetry) {
  const analysis = analyse(t);
  const graph = graphOf(t);
  const start = Date.parse(t.start);
  const ids = new Set(t.services);
  const services = t.services.map((id) => {
    const onset = analysis.primaryOnset[id] ?? analysis.firstOnset[id];
    const m = t.metrics[id];
    return {
      id,
      calls: [...new Set(graph[id] ?? [])].filter((dep) => dep !== id && ids.has(dep)),
      onset: onset ? { index: onset.index, signal: signals[onset.metric] } : null,
      errors: (m?.error_rate ?? []) as (number | null)[],
      latency: (m?.p95_ms ?? []) as (number | null)[],
      alerts: t.alerts.filter((a) => a.service === id).map((a) => Math.max(0, Math.ceil((Date.parse(a.ts) - start) / (t.step_s * 1000)))),
    };
  });
  return { start, step: t.step_s, points: t.points, services };
}

export type ServiceMapData = ReturnType<typeof serviceMap>;
export type Service = ServiceMapData["services"][number];
