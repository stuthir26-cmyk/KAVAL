// Deterministic signal analysis: normal bands, onsets, and the who-broke-first ranking.
// No AI here. This is the part that shrinks what Gemini has to read.

import type { MetricName, Suspect, Telemetry } from "./types";
import { downstreamOf, graphOf, type CallGraph } from "./topology";

export const PRIMARY: MetricName[] = ["error_rate", "p95_ms", "restarts"];
export const SECONDARY: MetricName[] = ["cpu", "mem_mb"];
const BASELINE_POINTS = 24; // first 6 minutes are treated as "normal"
const HEALTHY_GAP = 2; // two normal readings end an outage, just as two high ones start it

/**
 * Failing this often is never "normal". An outage that ended a few minutes ago can sit inside
 * the baseline; without this limit the next outage would look normal next to it.
 */
export const NEVER_NORMAL_ERROR_RATE = 0.2;

export interface SignalOnset {
  service: string;
  metric: MetricName | "absent" | "down";
  index: number;
  ts: string;
  band: number; // upper edge of normal
  before: number; // typical value before onset
  after: number; // peak after onset
  over?: boolean; // back to normal by the end of the window
}

export interface Analysis {
  onsets: Record<string, SignalOnset[]>; // per service, sorted by index
  primaryOnset: Record<string, SignalOnset | null>;
  firstOnset: Record<string, SignalOnset | null>;
}

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

export function tsAt(t: Telemetry, index: number): string {
  return new Date(Date.parse(t.start) + index * t.step_s * 1000).toISOString().replace(".000Z", "Z");
}

export function indexAt(t: Telemetry, ts: string): number {
  return Math.round((Date.parse(ts) - Date.parse(t.start)) / 1000 / t.step_s);
}

function band(series: number[], metric: MetricName): { upper: number; typical: number } {
  const seen = series.slice(0, BASELINE_POINTS).filter(isNum);
  if (!seen.length) return { upper: Infinity, typical: NaN };
  const base = metric === "error_rate" ? seen.filter((v) => v <= NEVER_NORMAL_ERROR_RATE) : seen;
  if (!base.length) return { upper: NEVER_NORMAL_ERROR_RATE, typical: 0 };
  const mean = base.reduce((a, b) => a + b, 0) / base.length;
  const sd = Math.sqrt(base.reduce((a, b) => a + (b - mean) ** 2, 0) / base.length);
  const floor: Record<MetricName, number> = {
    error_rate: 0.02, // ignore anything under 2 points of error rate
    p95_ms: Math.max(mean * 0.6, 15),
    restarts: 0.5,
    cpu: 0.35,
    mem_mb: mean * 0.3,
    available: 0,
  };
  const upper = mean + Math.max(3 * sd, floor[metric]);
  return { upper: metric === "error_rate" ? Math.min(upper, NEVER_NORMAL_ERROR_RATE) : upper, typical: mean };
}

/**
 * Where the outage starts: two readings in a row above normal. If the series recovered and
 * then broke again, the latest outage counts, because that is the one being asked about.
 */
function onsetIndex(series: number[], upper: number): { index: number; over: boolean } {
  let onset = -1;
  let healthy = 0;
  for (let i = BASELINE_POINTS; i < series.length - 1; i++) {
    const high = isNum(series[i]) && series[i] > upper;
    if (high && isNum(series[i + 1]) && series[i + 1] > upper && (onset < 0 || healthy >= HEALTHY_GAP)) onset = i;
    healthy = high ? 0 : healthy + 1;
  }
  return { index: onset, over: healthy > HEALTHY_GAP };
}

export function analyse(t: Telemetry): Analysis {
  const onsets: Analysis["onsets"] = {};
  for (const s of t.services) {
    const list: SignalOnset[] = [];
    const m = t.metrics[s] ?? {};
    for (const metric of [...PRIMARY, ...SECONDARY]) {
      const series = (m[metric] ?? []).map((v) => (v === null ? NaN : v)) as number[];
      if (!series.length) continue;
      const { upper, typical } = band(series, metric);
      const { index: i, over } = onsetIndex(series, upper);
      if (i >= 0) {
        const peak = Math.max(...series.slice(i).filter(isNum));
        list.push({ service: s, metric, index: i, ts: tsAt(t, i), band: upper, before: typical, after: peak, over });
      }
      // Series that stops reporting (pods gone) counts as a primary "absent" onset.
      // Not on live clusters, where we know the replica count: there, a service that simply
      // gets no traffic (because its caller is broken) must not look broken itself.
      if (metric === "error_rate" && !m.available?.length) {
        const firstGap = series.findIndex((v, i) => i >= BASELINE_POINTS && !isNum(v));
        const hadData = series.slice(0, BASELINE_POINTS).some(isNum);
        if (firstGap > 0 && hadData && series.slice(firstGap).every((v) => !isNum(v))) {
          list.push({ service: s, metric: "absent", index: firstGap, ts: tsAt(t, firstGap), band: 0, before: typical, after: NaN });
        }
      }
    }
    // "No copies running": ready replicas fell to 0 after the baseline had at least one.
    const avail = (m.available ?? []).map((v) => (v === null ? NaN : v)) as number[];
    if (avail.length) {
      // Any earlier reading with copies counts: Kaval's own watcher may have started mid-window.
      for (let i = BASELINE_POINTS; i < avail.length; i++) {
        const before = avail.slice(0, i).filter((v) => isNum(v) && v >= 1);
        if (before.length && isNum(avail[i]) && avail[i] === 0 && (i + 1 >= avail.length || !isNum(avail[i + 1]) || avail[i + 1] === 0)) {
          const typical = Math.max(...before);
          list.push({ service: s, metric: "down", index: i, ts: tsAt(t, i), band: 1, before: typical, after: 0 });
          break;
        }
      }
    }
    list.sort((a, b) => a.index - b.index);
    onsets[s] = list;
  }
  // A blip that has already ended (a paused laptop, one slow request) did not cause an outage
  // that is still going on. It only counts when nothing else is wrong.
  const failing = Object.values(onsets).some((l) => l.some((o) => !o.over && (o.metric === "error_rate" || o.metric === "down" || o.metric === "absent")));
  if (failing) for (const s of t.services) onsets[s] = onsets[s].filter((o) => !o.over);
  const primaryOnset: Analysis["primaryOnset"] = {};
  const firstOnset: Analysis["firstOnset"] = {};
  for (const s of t.services) {
    const l = onsets[s] ?? [];
    primaryOnset[s] = l.find((o) => o.metric === "absent" || o.metric === "down" || PRIMARY.includes(o.metric as MetricName)) ?? null;
    firstOnset[s] = l[0] ?? null;
  }
  return { onsets, primaryOnset, firstOnset };
}

/** Earliest dependency (transitive) whose primary signals broke at or before this service's. */
export function earlierDependency(a: Analysis, service: string, g?: CallGraph): SignalOnset | null {
  const mine = a.primaryOnset[service];
  if (!mine) return null;
  let best: SignalOnset | null = null;
  for (const d of downstreamOf(service, g)) {
    const o = a.primaryOnset[d];
    if (o && o.index <= mine.index && (!best || o.index < best.index)) best = o;
  }
  return best;
}

export function rankSuspects(t: Telemetry, a: Analysis): Suspect[] {
  const alertCount: Record<string, number> = {};
  for (const al of t.alerts) alertCount[al.service] = (alertCount[al.service] ?? 0) + 1;

  const out: Suspect[] = [];
  for (const s of t.services) {
    const first = a.firstOnset[s];
    if (!first) continue;
    const primary = a.primaryOnset[s];
    const dep = earlierDependency(a, s, graphOf(t));
    let score = 1;
    if (!primary) score *= 0.35; // resource-only noise (CPU, memory) without user-facing impact
    if (dep) score *= 0.3;
    const onsetIdx = (primary ?? first).index;
    const hasChange = t.changes.some((c) => {
      if (c.service !== s) return false;
      const ci = indexAt(t, c.ts);
      return ci <= onsetIdx && onsetIdx - ci <= 120; // within 30 min before onset
    });
    if (hasChange) score += 0.25;
    score += Math.max(0, (t.points - onsetIdx) / t.points) * 0.1; // earlier is slightly better
    out.push({
      service: s,
      onset: (primary ?? first).ts,
      signals: (a.onsets[s] ?? []).map((o) => o.metric),
      alerts: alertCount[s] ?? 0,
      demoted_by: dep?.service,
      score: +score.toFixed(3),
      evidence_ids: [],
    });
  }
  out.sort((x, y) => y.score - x.score || (x.onset ?? "").localeCompare(y.onset ?? ""));
  return out;
}
