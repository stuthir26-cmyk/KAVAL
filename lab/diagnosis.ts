import type { Telemetry, Verdict } from "../src/lib/types";
import { investigate } from "../src/lib/investigate";
import { steps, check, type Snapshot, type Step } from "./shared";

// Observations only. Never pass the selected drill or the expected rollback to the model.
export function collect(s: Snapshot): Telemetry {
  const { samples, attempts, active, previous } = s;
  check(samples.length >= 26 && previous, "Waiting for measurements");
  const topology = {
    storefront: ["checkout", "issuance"],
    checkout: ["payment"],
    issuance: ["payment"],
    payment: [],
  };
  const t: Telemetry = {
    services: Object.keys(topology),
    topology,
    start: samples[0].at,
    step_s: 1,
    points: samples.length,
    source: "recorded: local insurance",
    metrics: {},
    logs: [],
    spans: [],
    events: [],
    changes: [],
    alerts: [],
    missing: [],
  };
  for (const key of [...steps, "payment"] as const) {
    t.metrics[key] = {
      error_rate: samples.map((point) => Number(point[key] !== 200)),
    };
    if (key !== "payment" && active.routes[key] !== previous.routes[key]) {
      t.changes.push({
        service: key,
        kind: "config",
        ts: active.at,
        previous: previous.routes[key],
        detail: active.routes[key],
      });
    }
  }
  if (s.decoy)
    t.changes.push({
      service: "storefront",
      kind: "config",
      ts: s.decoy,
      detail: "Updated support label",
    });
  for (const a of attempts.filter(
    (a) => !a.policy && a.version === active.version,
  )) {
    t.alerts.push({
      name: "PurchaseFailed",
      service: "storefront",
      severity: "critical",
      ts: a.at,
    });
    t.spans.push({
      service: "storefront",
      trace_id: a.ref,
      span_id: a.ref,
      op: "Submit quote",
      status: "ERROR",
      duration_ms: a.duration,
      ts: a.at,
    });
    for (const k of steps) {
      if (!a.result[k]) continue;
      const bad = a.result[k] !== 200;
      t.logs.push({
        ts: a.at,
        service: k,
        trace_id: a.ref,
        level: bad ? "ERROR" : "INFO",
        msg:
          "Provider POST " + active.routes[k] + " returned HTTP " + a.result[k],
      });
      t.spans.push({
        service: k,
        trace_id: a.ref,
        span_id: a.ref + "-" + k,
        parent: a.ref,
        op: "POST " + active.routes[k],
        status: bad ? "ERROR" : "OK",
        duration_ms: a.duration,
        ts: a.at,
      });
    }
  }
  return t;
}
export async function diagnose(t: Telemetry) {
  const v = await investigate(t, { useGemini: false });
  // A reversible config and independent negative checks must agree. One service
  // appearing first in the same sample cannot establish the order of a cascade.
  const roots = steps.filter(
    (k) =>
      v.suspects.some((x) => x.service === k) &&
      t.changes.some((c) => c.service === k) &&
      t.metrics[k].error_rate!.length >= 26 &&
      t.metrics[k].error_rate!.slice(0, 24).every((r) => r === 0) &&
      t.metrics[k].error_rate!.slice(-2).every((r) => r === 1),
  );
  const checks = t.metrics.payment?.error_rate?.slice(-2) ?? [];
  const providerOK = checks.length === 2 && checks.every((x) => x === 0);
  const confirmed =
    providerOK &&
    roots.length > 0 &&
    steps.every(
      (k) => roots.includes(k) || !t.changes.some((c) => c.service === k),
    ) &&
    t.logs.some(
      (l) => roots.includes(l.service as Step) && l.msg.includes("HTTP 404"),
    ) &&
    roots.every((k) => t.changes.find((c) => c.service === k)?.previous);
  v.action = null;
  if (roots.length > 1 && v.top) {
    v.top.summary =
      "Two routes failed independently in the same sampling interval. Inspect checkout and issuance together.";
  }
  v.claims = v.claims.filter((c) => !c.text.includes("first service"));
  if (roots.length > 1)
    v.confidence_notes.push(
      "Both paths failed in the same sample. Timing cannot establish which failed first.",
    );
  if (!confirmed)
    v.confidence_notes.push(
      "Evidence is insufficient to propose a rollback. Assign this incident to an engineer.",
    );
  return { verdict: v, roots, confirmed, providerOK };
}
export function cleanReview(v: Verdict) {
  return {
    mode: v.mode,
    model: v.model,
    claims: v.claims,
    top: v.top,
    confidence: v.confidence,
    notes: v.confidence_notes,
  };
}
