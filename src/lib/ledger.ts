// The evidence ledger: every telemetry item Kaval may cite gets a stable ID (E-01...).
// Gemini only ever sees ledger items, never the raw firehose.

import type { Evidence, MetricName, Suspect, Telemetry } from "./types";
import type { Analysis, SignalOnset } from "./analysis";
import { indexAt, tsAt } from "./analysis";
import { redact } from "./redact";

export const hhmmss = (ts: string) => ts.slice(11, 19);

export class Ledger {
  items: Evidence[] = [];
  private keys = new Map<string, string>();

  add(key: string, e: Omit<Evidence, "id">): string {
    const existing = this.keys.get(key);
    if (existing) return existing;
    const id = `E-${String(this.items.length + 1).padStart(2, "0")}`;
    this.items.push({ ...e, text: redact(e.text), id });
    this.keys.set(key, id);
    return id;
  }
  get(id: string) {
    return this.items.find((e) => e.id === id);
  }
}

function fmtMetric(metric: MetricName | "absent" | "down", v: number): string {
  if (!Number.isFinite(v)) return "no data";
  switch (metric) {
    case "error_rate":
      return `${(v * 100).toFixed(v < 0.1 ? 1 : 0)}%`;
    case "p95_ms":
      return `${Math.round(v)} ms`;
    case "restarts":
      return `${Math.round(v)}`;
    case "cpu":
      return `${v.toFixed(2)} cores`;
    case "mem_mb":
      return `${Math.round(v)} MiB`;
    default:
      return String(v);
  }
}

export function addMetricEvidence(l: Ledger, t: Telemetry, o: SignalOnset): string {
  const series = (t.metrics[o.service]?.[o.metric === "absent" ? "error_rate" : o.metric === "down" ? "available" : o.metric] ?? []) as (number | null)[];
  const from = Math.max(0, o.index - 8);
  const to = Math.min(t.points - 1, o.index + 12);
  let text: string;
  if (o.metric === "down") {
    text = `${o.service} had no copies running from ${hhmmss(o.ts)} (ready replicas ${Math.round(o.before)} → 0)`;
  } else if (o.metric === "absent") {
    text = `${o.service} stopped reporting metrics at ${hhmmss(o.ts)} (no pods scraped)`;
  } else if (o.metric === "restarts") {
    text = `${o.service} container restarts began at ${hhmmss(o.ts)}, ${fmtMetric("restarts", o.after)} restarts by window end`;
  } else {
    text = `${o.service} ${o.metric} left its normal band at ${hhmmss(o.ts)}: ${fmtMetric(o.metric, o.before)} typical, band ≤ ${fmtMetric(o.metric, o.band)}, peak ${fmtMetric(o.metric, o.after)}`;
  }
  return l.add(`metric:${o.service}:${o.metric}`, {
    source: "metric",
    service: o.service,
    ts: tsAt(t, from),
    ts_end: tsAt(t, to),
    text,
    raw: {
      metric: o.metric,
      onset: o.ts,
      band: o.band,
      step_s: t.step_s,
      start: tsAt(t, from),
      values: series.slice(from, to + 1),
      onset_offset: o.index - from,
    },
  });
}

const template = (msg: string) =>
  msg
    .replace(/\b[0-9a-f]{6,}\b/gi, "#")
    .replace(/\d+/g, "N")
    .slice(0, 140);

export function addLogEvidence(l: Ledger, t: Telemetry, service: string, sinceIdx: number, limit = 3): string[] {
  const groups = new Map<string, { first: (typeof t.logs)[number]; count: number; lines: typeof t.logs }>();
  for (const line of t.logs) {
    if (line.service !== service || line.level === "INFO") continue;
    if (indexAt(t, line.ts) < sinceIdx) continue;
    const k = `${line.level}:${template(line.msg)}`;
    const g = groups.get(k);
    if (g) {
      g.count++;
      if (g.lines.length < 3) g.lines.push(line);
    } else groups.set(k, { first: line, count: 1, lines: [line] });
  }
  const ids: string[] = [];
  [...groups.entries()]
    .sort((a, b) => a[1].first.ts.localeCompare(b[1].first.ts))
    .slice(0, limit)
    .forEach(([k, g]) => {
      ids.push(
        l.add(`log:${service}:${k}`, {
          source: "log",
          service,
          ts: g.first.ts,
          text: `${service} ${g.first.level} ×${g.count} from ${hhmmss(g.first.ts)}: "${g.first.msg.slice(0, 160)}"`,
          raw: g.lines,
        }),
      );
    });
  return ids;
}

export function addEventEvidence(l: Ledger, t: Telemetry, service: string): string[] {
  const groups = new Map<string, typeof t.events>();
  for (const e of t.events) {
    if (e.service !== service) continue;
    const g = groups.get(e.reason) ?? [];
    g.push(e);
    groups.set(e.reason, g);
  }
  return [...groups.entries()].map(([reason, list]) =>
    l.add(`event:${service}:${reason}`, {
      source: "event",
      service,
      ts: list[0].ts,
      text: `k8s event ${reason} on ${list[0].object} ×${list.length} from ${hhmmss(list[0].ts)}: ${list[0].message}`,
      raw: list,
    }),
  );
}

export function addChangeEvidence(l: Ledger, t: Telemetry, service?: string): string[] {
  return t.changes
    .filter((c) => !service || c.service === service)
    .map((c) =>
      l.add(`change:${c.service}:${c.ts}`, {
        source: "change",
        service: c.service,
        ts: c.ts,
        text: `${c.kind} change on ${c.service} at ${hhmmss(c.ts)}: ${c.detail}${c.previous ? ` (was ${c.previous})` : ""}${c.settled === "replaced" ? " [already reversed or replaced]" : ""}`,
        raw: c,
      }),
    );
}

export function addTraceEvidence(l: Ledger, t: Telemetry, service: string, sinceIdx: number): string | null {
  const after = t.spans.filter((s) => indexAt(t, s.ts) >= sinceIdx);
  const errored = after.find((s) => s.service === service && s.status === "ERROR");
  const slow = after
    .filter((s) => s.service === service)
    .sort((a, b) => b.duration_ms - a.duration_ms)[0];
  const pick = errored ?? slow;
  if (!pick) return null;
  const trace = t.spans.filter((s) => s.trace_id === pick.trace_id);
  const desc = errored
    ? `span ${pick.op} on ${service} returned ERROR at ${hhmmss(pick.ts)}`
    : `slowest ${service} span ${pick.op}: ${pick.duration_ms} ms at ${hhmmss(pick.ts)}`;
  return l.add(`trace:${pick.trace_id}:${service}`, {
    source: "trace",
    service,
    ts: pick.ts,
    text: `trace ${pick.trace_id.slice(0, 8)}: ${desc} (${trace.length} spans in trace)`,
    raw: trace,
  });
}

export function addAlertSummary(l: Ledger, t: Telemetry): string {
  const by: Record<string, number> = {};
  for (const a of t.alerts) by[a.service] = (by[a.service] ?? 0) + 1;
  const parts = Object.entries(by)
    .sort((a, b) => b[1] - a[1])
    .map(([s, n]) => `${s} ${n}`);
  return l.add("alerts:summary", {
    source: "alert",
    service: "*",
    ts: t.alerts[0]?.ts ?? t.start,
    ts_end: t.alerts.at(-1)?.ts,
    text: `${t.alerts.length} alert firings across ${parts.length} services: ${parts.join(", ")}`,
    raw: t.alerts.slice(0, 50),
  });
}

/** Build the initial ledger around the top suspects. */
export function buildLedger(t: Telemetry, a: Analysis, suspects: Suspect[], top = 4): Ledger {
  const l = new Ledger();
  addAlertSummary(l, t);
  const focus = new Set(suspects.slice(0, top).map((s) => s.service));
  for (const s of suspects.slice(0, top)) if (s.demoted_by) focus.add(s.demoted_by);
  for (const s of suspects) {
    if (!focus.has(s.service)) continue;
    const ids: string[] = [];
    for (const o of a.onsets[s.service] ?? []) ids.push(addMetricEvidence(l, t, o));
    const since = Math.max(0, (a.firstOnset[s.service]?.index ?? 0) - 8);
    ids.push(...addLogEvidence(l, t, s.service, since));
    ids.push(...addEventEvidence(l, t, s.service));
    ids.push(...addChangeEvidence(l, t, s.service));
    const tr = addTraceEvidence(l, t, s.service, since);
    if (tr) ids.push(tr);
    s.evidence_ids = ids;
  }
  // Changes on other services are cheap and catch "it was the deploy" cases.
  addChangeEvidence(l, t);
  return l;
}

export function rawItemCount(t: Telemetry): number {
  let n = t.logs.length + t.spans.length + t.events.length + t.changes.length + t.alerts.length;
  for (const s of Object.values(t.metrics)) for (const v of Object.values(s)) n += v?.length ?? 0;
  return n;
}
