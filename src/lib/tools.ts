// Read-only falsification tools. Gemini chooses which test to run for each hypothesis;
// these functions run it against telemetry and report whether the hypothesis survived.
// None of these can change anything.

import type { FalsificationTest, TestResult, Telemetry, MetricName } from "./types";
import type { Analysis } from "./analysis";
import { earlierDependency, indexAt } from "./analysis";
import { Ledger, addMetricEvidence, addLogEvidence, addEventEvidence, addChangeEvidence, addTraceEvidence, hhmmss } from "./ledger";
import { dependenciesOf, graphOf } from "./topology";
import { redact } from "./redact";

export const TOOL_DOCS = {
  onset_order:
    "onset_order(service): FAILS if any dependency of `service` broke at or before it. Use to test whether a service is a victim of something downstream.",
  metric_anomalous:
    "metric_anomalous(service, metric): FAILS if `metric` (error_rate | p95_ms | restarts | cpu | mem_mb | available) never left its normal band for `service` (available = ready copies; it fails unless they fell to 0).",
  logs_match:
    "logs_match(service, pattern): FAILS if no WARN/ERROR log line from `service` matches the case-insensitive `pattern` (plain words, | for OR).",
  recent_change:
    "recent_change(service): FAILS if `service` had no deploy, config, resource-limit, scale or chaos change in the 30 minutes before its onset.",
  k8s_event:
    "k8s_event(service, reason): FAILS if no Kubernetes event with this reason (e.g. OOMKilled, BackOff, Failed, ScalingReplicaSet) exists for `service`.",
  get_trace:
    "get_trace(service): FAILS if traces show only normal spans for `service`, or if a downstream child span in the same trace already failed or accounted for >=70% of the duration (meaning `service` is a victim). Inconclusive if traces are missing or the service has no post-onset spans.",
} as const;

const METRICS: MetricName[] = ["error_rate", "p95_ms", "restarts", "cpu", "mem_mb", "available"];

/** Event reasons Gemini may ask about. Anything else (e.g. a sentence) makes the test inconclusive, not failed. */
export const K8S_REASONS = ["OOMKilled", "BackOff", "Failed", "ScalingReplicaSet", "Pulled", "Killing", "Unhealthy", "FailedScheduling", "ErrImagePull", "ImagePullBackOff", "Evicted"];
export const PATTERN_HINT = "1 to 4 plain keywords from a log line, | for OR, e.g. timeout|refused. Not a sentence.";

/** Which arguments each tool takes besides `service`. Extra keys from the model are dropped. */
export const TOOL_ARGS: Record<string, string[]> = { onset_order: [], metric_anomalous: ["metric"], logs_match: ["pattern"], recent_change: [], k8s_event: ["reason"], get_trace: [] };

export function cleanArgs(tool: string, args: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = { service: String(args.service ?? "") };
  for (const k of TOOL_ARGS[tool] ?? []) if (args[k] !== undefined && args[k] !== "") out[k] = String(args[k]);
  return out;
}

/**
 * Gemini's log pattern as a safe RegExp. Only words, "|" and a gap between words survive: Gemini
 * often writes "Hold.*ended", and dropping the "*" would search for text that is in no log and
 * rule out the right cause. Gaps are short and few, so no pattern can be slow.
 */
export function safePattern(p: string): RegExp | null {
  const GAP = "\u0001";
  let gaps = 0;
  const cleaned = p
    .slice(0, 120)
    .replace(/\\s[*+]?/g, " ")
    .replace(/(?:\.|\\[wdSW])[*+]\??/g, () => (++gaps <= 2 ? GAP : " "))
    .replace(/[^\w\s|.:\-=/\u0001]/g, " ");
  const words = cleaned
    .split("|")
    .map((x) => x.trim().replace(/^[\s\u0001]+|[\s\u0001]+$/g, "").replace(/[.]/g, "\\.").replace(/[\s\u0001]*\u0001[\s\u0001]*/g, ".{0,60}"))
    .filter(Boolean);
  return words.length ? new RegExp(words.join("|"), "i") : null;
}

/**
 * Metrics are read every step, so two services that break together can appear in the wrong order:
 * the one whose requests all fail crosses its limit sooner than the one that caused it. When a
 * dependency broke within 15 seconds of it, the traces decide which of them failed first.
 */
function failedInside(t: Telemetry, a: Analysis, service: string, index: number) {
  // Services send their traces every 2 seconds, so the newest requests may not show their other half yet.
  const settled = Date.parse(t.start) + t.points * t.step_s * 1000 - 4000;
  const complete = (s: Telemetry["spans"][number]) => Date.parse(s.ts) < settled || t.spans.some((c) => c.trace_id === s.trace_id && c.parent === s.span_id);
  const failed = t.spans.filter((s) => s.service === service && s.status === "ERROR" && complete(s) && indexAt(t, s.ts) >= index - 1 && !t.spans.some((p) => p.trace_id === s.trace_id && p.span_id === s.parent && p.service === service));
  if (!failed.length) return null;
  for (const name of dependenciesOf(service, graphOf(t))) {
    const onset = a.onsets[name]?.[0];
    if (!onset || (onset.index - index) * t.step_s > Math.max(15, t.step_s)) continue;
    const inside = failed.filter((s) => t.spans.some((c) => c.trace_id === s.trace_id && c.parent === s.span_id && c.service === name && c.status === "ERROR")).length;
    if (inside / failed.length >= 0.8) return { onset, inside, total: failed.length };
  }
  return null;
}

/** Findings go to Gemini (hypothesis board, function responses), so they are redacted like the ledger. */
export function runTest(test: FalsificationTest, t: Telemetry, a: Analysis, l: Ledger): TestResult {
  const r = runTestRaw(test, t, a, l);
  return { ...r, finding: redact(r.finding) };
}

function runTestRaw(test: FalsificationTest, t: Telemetry, a: Analysis, l: Ledger): TestResult {
  const service = String(test.args.service ?? "");
  const base = { ...test, evidence_ids: [] as string[] };
  if (!t.services.includes(service)) {
    return { ...base, passed: true, inconclusive: true, finding: `Unknown service "${service}", test skipped.` };
  }
  const onset = a.primaryOnset[service] ?? a.firstOnset[service];

  switch (test.tool) {
    case "onset_order": {
      if (!onset) {
        return { ...base, passed: false, finding: `${service} shows no abnormal signal in the window, so it cannot be the first to break.` };
      }
      const dep = earlierDependency(a, service, graphOf(t));
      if (!dep) {
        const cause = failedInside(t, a, service, onset.index);
        if (cause) {
          const ids = [addMetricEvidence(l, t, cause.onset), addMetricEvidence(l, t, onset), addTraceEvidence(l, t, service, Math.max(0, onset.index - 1))];
          return {
            ...base,
            passed: false,
            evidence_ids: ids.filter((x): x is string => !!x),
            finding: `${cause.onset.service}, a dependency of ${service}, broke within seconds of it, and ${cause.inside} of ${cause.total} failed ${service} requests in the traces failed inside ${cause.onset.service}.`,
          };
        }
        const id = addMetricEvidence(l, t, onset);
        return { ...base, passed: true, evidence_ids: [id], finding: `No dependency of ${service} broke before it (its onset ${hhmmss(onset.ts)}).` };
      }
      const ids = [addMetricEvidence(l, t, dep), addMetricEvidence(l, t, onset)];
      return {
        ...base,
        passed: false,
        evidence_ids: ids,
        finding: `${dep.service}, a dependency of ${service}, broke first (${hhmmss(dep.ts)} vs ${hhmmss(onset.ts)}).`,
      };
    }
    case "metric_anomalous": {
      const metric = String(test.args.metric ?? "") as MetricName;
      if (!METRICS.includes(metric)) return { ...base, passed: true, inconclusive: true, finding: `Unknown metric "${metric}".` };
      const series = t.metrics[service]?.[metric];
      if (!series?.length) {
        return { ...base, passed: true, inconclusive: true, finding: `No ${metric} series for ${service}; cannot test.` };
      }
      const o = (a.onsets[service] ?? []).find(
        (x) => x.metric === metric || (metric === "error_rate" && (x.metric === "absent" || x.metric === "down")) || (metric === "available" && x.metric === "down"),
      );
      if (!o) return { ...base, passed: false, finding: `${service} ${metric} stayed inside its normal band for the whole window.` };
      return { ...base, passed: true, evidence_ids: [addMetricEvidence(l, t, o)], finding: `${service} ${metric} left its band at ${hhmmss(o.ts)}.` };
    }
    case "logs_match": {
      if (t.missing.some((m) => m.source === "log" && (!m.service || m.service === service))) {
        return { ...base, passed: true, inconclusive: true, finding: `Logs for ${service} are missing in this window; cannot test.` };
      }
      const re = safePattern(String(test.args.pattern ?? ""));
      if (!re) return { ...base, passed: true, inconclusive: true, finding: "Pattern was empty after sanitising." };
      if (re.source.split("|").some((alt) => alt.trim().split(/\s+/).length > 4)) {
        return { ...base, passed: true, inconclusive: true, finding: "Pattern reads like a sentence, not log keywords; test skipped." };
      }
      const hits = t.logs.filter((x) => x.service === service && x.level !== "INFO" && re.test(x.msg));
      if (!hits.length) return { ...base, passed: false, finding: `No WARN/ERROR line from ${service} matches /${re.source}/.` };
      const ids = addLogEvidence(l, t, service, indexAt(t, hits[0].ts), 2);
      return { ...base, passed: true, evidence_ids: ids, finding: `${hits.length} ${service} lines match /${re.source}/, first at ${hhmmss(hits[0].ts)}.` };
    }
    case "recent_change": {
      const ref = onset ? onset.index : t.points - 1;
      const ch = t.changes.filter((c) => c.service === service && indexAt(t, c.ts) <= ref && ref - indexAt(t, c.ts) <= 120);
      if (!ch.length) return { ...base, passed: false, finding: `No change to ${service} in the 30 minutes before its onset.` };
      const ids = addChangeEvidence(l, t, service);
      // Live clusters mark reversed changes; then cite the one still in effect. Recorded incidents
      // have no marks and keep citing the first, so the published evaluation stays comparable.
      const cited = (ch.some((c) => c.settled) && ch.filter((c) => !c.settled).at(-1)) || ch[0];
      return { ...base, passed: true, evidence_ids: ids, finding: `${cited.kind} change on ${service} at ${hhmmss(cited.ts)}: ${cited.detail}.` };
    }
    case "k8s_event": {
      const given = String(test.args.reason ?? "").trim();
      if (!/^[A-Za-z]{2,40}$/.test(given)) {
        return { ...base, passed: true, inconclusive: true, finding: `"${given.slice(0, 60)}" is not a Kubernetes event reason; test skipped.` };
      }
      if (t.missing.some((m) => m.source === "event" && (!m.service || m.service === service))) {
        return { ...base, passed: true, inconclusive: true, finding: `Kubernetes events for ${service} are missing in this window; cannot test.` };
      }
      const reason = given.toLowerCase();
      const ev = t.events.filter((e) => e.service === service && e.reason.toLowerCase() === reason);
      if (!ev.length) return { ...base, passed: false, finding: `No ${test.args.reason} event for ${service}.` };
      return { ...base, passed: true, evidence_ids: addEventEvidence(l, t, service), finding: `${ev.length} ${ev[0].reason} events for ${service}, first at ${hhmmss(ev[0].ts)}.` };
    }
    case "get_trace": {
      if (t.missing.some((m) => m.source === "trace" && (!m.service || m.service === service)) || !t.spans.length) {
        return { ...base, passed: true, inconclusive: true, finding: `Traces for ${service} are missing in this window; cannot test.` };
      }
      const sinceIdx = Math.max(0, (onset?.index ?? 0) - 4);
      const postSpans = t.spans.filter((s) => s.service === service && indexAt(t, s.ts) >= sinceIdx);
      if (!postSpans.length) {
        return { ...base, passed: true, inconclusive: true, finding: `No post-onset trace spans recorded for ${service}; pod may be absent or untraced.` };
      }
      const errored = postSpans.find((s) => s.status === "ERROR");
      const pick = errored ?? [...postSpans].sort((x, y) => y.duration_ms - x.duration_ms)[0];
      const trace = t.spans.filter((s) => s.trace_id === pick.trace_id);
      const children = trace.filter((s) => s.parent === pick.span_id && s.service !== service);
      const evId = addTraceEvidence(l, t, service, sinceIdx) ?? addTraceEvidence(l, t, service, 0);
      const evidence_ids = evId ? [evId] : [];

      if (pick.status === "ERROR") {
        const errChild = children.find((c) => c.status === "ERROR");
        if (errChild) {
          const childEv = addTraceEvidence(l, t, errChild.service, sinceIdx) ?? addTraceEvidence(l, t, errChild.service, 0);
          if (childEv && !evidence_ids.includes(childEv)) evidence_ids.push(childEv);
          return {
            ...base,
            passed: false,
            evidence_ids,
            finding: `Trace ${pick.trace_id.slice(0, 8)} shows ${service} (${pick.op}, ${pick.duration_ms} ms) errored, but child span ${errChild.service} (${errChild.op}) also returned ERROR.`,
          };
        }
        return {
          ...base,
          passed: true,
          evidence_ids,
          finding: `Trace ${pick.trace_id.slice(0, 8)} shows ${service} (${pick.op}, ${pick.duration_ms} ms) returned ERROR with no failing downstream child span.`,
        };
      }

      const preSpans = t.spans.filter((s) => s.service === service && indexAt(t, s.ts) < sinceIdx);
      const baselineMax = preSpans.length ? Math.max(...preSpans.map((s) => s.duration_ms)) : 0;
      const isSlow = preSpans.length ? pick.duration_ms > Math.max(baselineMax * 2, baselineMax + 50) : pick.duration_ms >= 200;
      if (!isSlow) {
        return {
          ...base,
          passed: false,
          evidence_ids,
          finding: `Traces for ${service} show only normal OK spans (slowest ${pick.op}: ${pick.duration_ms} ms).`,
        };
      }
      const slowChild = [...children].sort((x, y) => y.duration_ms - x.duration_ms)[0];
      if (slowChild && slowChild.duration_ms >= pick.duration_ms * 0.7) {
        const childEv = addTraceEvidence(l, t, slowChild.service, sinceIdx) ?? addTraceEvidence(l, t, slowChild.service, 0);
        if (childEv && !evidence_ids.includes(childEv)) evidence_ids.push(childEv);
        const pct = Math.round((slowChild.duration_ms / Math.max(1, pick.duration_ms)) * 100);
        return {
          ...base,
          passed: false,
          evidence_ids,
          finding: `Trace ${pick.trace_id.slice(0, 8)} shows ${service} took ${pick.duration_ms} ms, but downstream ${slowChild.service} (${slowChild.duration_ms} ms) accounted for ${pct}% of it.`,
        };
      }
      return {
        ...base,
        passed: true,
        evidence_ids,
        finding: `Trace ${pick.trace_id.slice(0, 8)} shows ${service} (${pick.op}) took ${pick.duration_ms} ms on its own (baseline <= ${baselineMax || "n/a"} ms, no slower child).`,
      };
    }
    default:
      return { ...base, passed: true, inconclusive: true, finding: `Unknown tool "${String(test.tool)}".` };
  }
}
