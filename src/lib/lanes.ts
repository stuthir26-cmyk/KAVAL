// "First break" lanes: one row per service with the moment it left its normal band,
// its alerts and any change made to it. Built from telemetry only, no AI and no ground truth,
// so the incident screen can show the story before anyone presses Investigate.

import type { Telemetry } from "./types";
import { analyse, indexAt } from "./analysis";

const METRIC_LABEL: Record<string, string> = {
  error_rate: "error rate",
  p95_ms: "p95 latency",
  restarts: "restarts",
  cpu: "CPU",
  mem_mb: "memory",
  absent: "stopped reporting",
  down: "no copies running",
  available: "copies running",
};

export interface Lane {
  service: string;
  /** Point index where the service first left its normal band, or null if it never did. */
  onset: number | null;
  onset_ts: string | null;
  signal: string | null;
  alerts: number;
  first_alert: number | null;
  changes: { index: number; ts: string; kind: string; detail: string }[];
}

export interface Lanes {
  start: string;
  step_s: number;
  points: number;
  lanes: Lane[];
  /** Services with no abnormal signal, alert or change in the window. */
  quiet: string[];
}

export function lanesOf(t: Telemetry): Lanes {
  const a = analyse(t);
  const all: Lane[] = t.services.map((s) => {
    const o = a.primaryOnset[s] ?? a.firstOnset[s];
    const al = t.alerts.filter((x) => x.service === s);
    return {
      service: s,
      onset: o ? o.index : null,
      onset_ts: o ? o.ts : null,
      signal: o ? (METRIC_LABEL[o.metric] ?? o.metric) : null,
      alerts: al.length,
      first_alert: al.length ? Math.min(...al.map((x) => indexAt(t, x.ts))) : null,
      changes: t.changes
        .filter((c) => c.service === s)
        .map((c) => ({ index: Math.max(0, Math.min(t.points - 1, indexAt(t, c.ts))), ts: c.ts, kind: c.kind, detail: c.detail })),
    };
  });
  const active = all.filter((l) => l.onset !== null || l.alerts > 0 || l.changes.length > 0);
  active.sort((x, y) => (x.onset ?? Infinity) - (y.onset ?? Infinity) || y.alerts - x.alerts || x.service.localeCompare(y.service));
  return {
    start: t.start,
    step_s: t.step_s,
    points: t.points,
    lanes: active,
    quiet: all.filter((l) => !active.includes(l)).map((l) => l.service),
  };
}
