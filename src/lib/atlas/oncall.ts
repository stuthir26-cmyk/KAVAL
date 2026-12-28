// Kaval's side of the Atlas integration, shaped like PagerDuty:
// a service has an integration key; the app sends trigger / resolve events to
// /api/events/v2/enqueue; events with the same dedup_key group into one incident.
// Kaval investigates on its own. Applying a fix always needs a signed-in approver.

import { randomBytes, timingSafeEqual } from "node:crypto";
import { getJson, setJson, del, many } from "./kv";
import * as atlas from "./client";
import type { OpsTelemetry } from "./atlas";
import { investigate } from "../investigate";
import { proposalSig } from "../actions";
import { pastIncidents, saveInvestigation, appendAudit } from "../store";
import type { ChangeRecord, FiredAlert, LogLine, Span, Telemetry, Verdict, ProposedAction } from "../types";

export interface Service {
  id: string;
  name: string;
  integration_key: string;
  created_at: string;
  last_event_at?: string;
}
export type IncidentStatus = "investigating" | "awaiting_approval" | "blocked" | "applied" | "resolved" | "handed_over";
export interface TimelineEntry {
  ts: string;
  actor: string;
  text: string;
  kind?: "alert" | "kaval" | "human" | "atlas" | "verify";
}
export interface Incident {
  id: string;
  number: number;
  service_id: string;
  dedup_key: string;
  title: string;
  severity: "critical" | "warning";
  status: IncidentStatus;
  opened_at: string;
  first_event_at: string;
  alerts_in: number;
  /** Customer purchases that failed while the incident was open. */
  failed_requests: { id: string; quote_id: string; premium: number; ts: string }[];
  rules?: Verdict;
  gemini?: Verdict;
  gemini_state: "pending" | "done" | "unavailable" | "off";
  gemini_note?: string;
  release_at_open: string;
  approval?: { by: string; at: string; decision: "approve" | "block" };
  fix?: { at: string; file: string; diff: string; before: string; after: string; probe: string };
  fix_error?: string;
  verified?: { at: string; request_id: string; quote_id: string; policy: string; checks_ok: number };
  resolved_at?: string;
  prevent?: { at: string; by: string; release: string };
  retry_bad?: { at: string; blocked: boolean; reason: string };
  timeline: TimelineEntry[];
}

const K = {
  services: "kaval:services",
  current: "kaval:incident:current",
  counter: "kaval:incident:counter",
  inc: (id: string) => `kaval:incident:${id}`,
  dedup: (k: string) => `kaval:dedup:${k}`,
};
const now = () => new Date().toISOString();

// ---------- services and keys

export async function services(): Promise<Service[]> {
  let list = await getJson<Service[]>(K.services);
  if (!list?.length) {
    list = [{ id: "PATLAS1", name: "Atlas Travel · checkout", integration_key: process.env.KAVAL_ATLAS_INTEGRATION_KEY || newKey(), created_at: now() }];
    await setJson(K.services, list);
  }
  return list;
}
function newKey() {
  return randomBytes(16).toString("hex");
}
export async function rotateKey(serviceId: string): Promise<Service | null> {
  const list = await services();
  const s = list.find((x) => x.id === serviceId);
  if (!s) return null;
  s.integration_key = newKey();
  await setJson(K.services, list);
  return s;
}
function sameKey(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
/** What Atlas holds: its integration key (in a real install, pasted into Atlas's settings). */
export async function atlasIntegrationKey() {
  return (await services())[0].integration_key;
}

// ---------- events (PagerDuty Events API v2 shape)

export interface EventBody {
  routing_key?: string;
  event_action?: "trigger" | "acknowledge" | "resolve";
  dedup_key?: string;
  payload?: { summary?: string; source?: string; severity?: string; timestamp?: string; custom_details?: Record<string, unknown> };
}
export type EventResult = { status: number; body: Record<string, unknown>; investigate?: string };

export async function ingest(e: EventBody): Promise<EventResult> {
  const list = await services();
  const svc = list.find((s) => e.routing_key && sameKey(String(e.routing_key), s.integration_key));
  if (!svc) return { status: 401, body: { status: "invalid key", message: "Unknown routing_key." } };
  if (!e.event_action || !["trigger", "acknowledge", "resolve"].includes(e.event_action)) {
    return { status: 400, body: { status: "invalid event", message: "event_action must be trigger, acknowledge or resolve." } };
  }
  const dedup = String(e.dedup_key ?? e.payload?.source ?? "default").slice(0, 120);
  svc.last_event_at = now();
  await setJson(K.services, list);
  const d = (e.payload?.custom_details ?? {}) as Record<string, string | number>;

  const openId = (await many([["GET", K.dedup(dedup)]]))[0] as string | null;
  const open = openId ? await getJson<Incident>(K.inc(openId)) : null;

  if (e.event_action === "resolve") {
    if (!open) return { status: 202, body: { status: "success", message: "No open incident for this dedup_key.", dedup_key: dedup } };
    await verify(open, d);
    return { status: 202, body: { status: "success", message: "Event processed", dedup_key: dedup, incident: open.id } };
  }
  if (e.event_action === "acknowledge") return { status: 202, body: { status: "success", dedup_key: dedup } };

  const summary = String(e.payload?.summary ?? "Alert").slice(0, 200);
  if (open) {
    open.alerts_in++;
    if (d.request_id && d.quote_id && !open.failed_requests.some((r) => r.id === d.request_id)) {
      open.failed_requests.push({ id: String(d.request_id), quote_id: String(d.quote_id), premium: Number(d.premium) || 0, ts: now() });
      open.timeline.push({ ts: now(), actor: "Atlas", kind: "alert", text: `Customer purchase failed · ${d.request_id} · HTTP ${d.status}` });
    }
    await setJson(K.inc(open.id), open);
    return { status: 202, body: { status: "success", message: "Event grouped into the open incident", dedup_key: dedup, incident: open.id } };
  }

  const n = Number((await many([["INCR", K.counter]]))[0]);
  const rel = (await atlas.telemetry()).release;
  const inc: Incident = {
    id: `INC-${String(n).padStart(4, "0")}`,
    number: n,
    service_id: svc.id,
    dedup_key: dedup,
    title: summary,
    severity: e.payload?.severity === "warning" ? "warning" : "critical",
    status: "investigating",
    opened_at: now(),
    first_event_at: String(e.payload?.timestamp ?? now()),
    alerts_in: 1,
    failed_requests: d.request_id && d.quote_id ? [{ id: String(d.request_id), quote_id: String(d.quote_id), premium: Number(d.premium) || 0, ts: now() }] : [],
    gemini_state: "pending",
    release_at_open: rel.id,
    timeline: [{ ts: now(), actor: String(e.payload?.source ?? "Atlas"), kind: "alert", text: `Alert received: ${summary}` }],
  };
  await setJson(K.inc(inc.id), inc);
  await many([
    ["SET", K.dedup(dedup), inc.id],
    ["SET", K.current, inc.id],
  ]);
  void forwardToPagerDuty("trigger", inc);
  return { status: 202, body: { status: "success", message: "Incident opened", dedup_key: dedup, incident: inc.id }, investigate: inc.id };
}

/** Optional: forward to a real PagerDuty service so its app (or WhatsApp) pages the on-call. */
async function forwardToPagerDuty(action: "trigger" | "resolve", inc: Incident, summary?: string) {
  const key = process.env.PAGERDUTY_ROUTING_KEY;
  if (!key) return;
  try {
    await fetch("https://events.pagerduty.com/v2/enqueue", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        routing_key: key,
        event_action: action,
        dedup_key: `kaval-${inc.id}`,
        payload: { summary: summary ?? `[Kaval] ${inc.title}`, source: "kaval", severity: inc.severity, custom_details: { incident: inc.id, status: inc.status } },
      }),
      signal: AbortSignal.timeout(4000),
    });
  } catch {
    /* paging is best effort; the incident is already open in Kaval */
  }
}

// ---------- incidents

export async function currentIncident(): Promise<Incident | null> {
  const id = (await many([["GET", K.current]]))[0] as string | null;
  return id ? getJson<Incident>(K.inc(id)) : null;
}
export const getIncident = (id: string) => getJson<Incident>(K.inc(id));
const save = (i: Incident) => setJson(K.inc(i.id), i);

// ---------- telemetry from Atlas, in Kaval's standard format

const SERVICES = ["atlas-web", "checkout", "payment-gateway", "policy-issuance"];
const TOPOLOGY = { "atlas-web": ["checkout"], checkout: ["payment-gateway", "policy-issuance"], "payment-gateway": [], "policy-issuance": [] };

export function atlasTelemetry(data: OpsTelemetry): Telemetry {
  const { checks: cks, purchases: buys, releases: rels } = data;
  const series = [...cks].reverse(); // oldest first, one check per second
  const start = series[0]?.ts ?? now();
  const sec = (ts: string) => Math.floor((Date.parse(ts) - Date.parse(start)) / 1000);
  const points = Math.max(series.length, 1);
  const tsAt = (i: number) => new Date(Date.parse(start) + i * 1000).toISOString();
  const err = (s: number) => (s === 200 ? 0 : 1);
  const metrics: Telemetry["metrics"] = {
    checkout: { error_rate: series.map((c) => err(c.checkout.status)), p95_ms: series.map((c) => c.checkout.ms) },
    "policy-issuance": { error_rate: series.map((c) => err(c.issuance.status)), p95_ms: series.map((c) => c.issuance.ms) },
    "payment-gateway": { error_rate: series.map((c) => err(c.gateway.status)), p95_ms: series.map((c) => c.gateway.ms) },
    "atlas-web": { error_rate: series.map(() => 0), p95_ms: series.map(() => 0) },
  };
  // Customer purchases: share failing in each second, and latency.
  const web = metrics["atlas-web"];
  const inWindow = buys.filter((b) => b.ts >= start);
  for (const b of inWindow) {
    const i = Math.min(points - 1, Math.max(0, sec(b.ts)));
    web.error_rate![i] = b.ok ? Math.max(web.error_rate![i], 0) : 1;
    web.p95_ms![i] = Math.max(web.p95_ms![i], b.ms);
  }
  const logs: LogLine[] = [];
  const spans: Span[] = [];
  let lastBad = "";
  for (const c of series) {
    if (c.checkout.status !== 200 && c.ts.slice(0, 18) !== lastBad) {
      lastBad = c.ts.slice(0, 18); // at most one line per 10 s
      const rel = rels.find((r) => r.id === c.release);
      logs.push({ ts: c.ts, service: "checkout", level: "ERROR", msg: `synthetic check: POST payment-gateway ${rel?.routes.checkout ?? "?"} returned ${c.checkout.status} Not Found` });
      logs.push({ ts: c.ts, service: "payment-gateway", level: "WARN", msg: `404 no such route: POST ${rel?.routes.checkout ?? "?"} (known routes: /v1/authorize, /v1/issue)` });
    }
  }
  for (const b of inWindow) {
    logs.push({ ts: b.ts, service: "atlas-web", level: b.ok ? "INFO" : "ERROR", msg: b.ok ? `purchase ${b.id} quote ${b.quote_id} ok policy ${b.policy}` : `purchase ${b.id} quote ${b.quote_id} failed: checkout returned ${b.status}`, trace_id: b.trace_id });
    if (!b.ok) logs.push({ ts: b.ts, service: "checkout", level: "ERROR", msg: `${b.id}: authorize via ${b.route} -> HTTP ${b.status}`, trace_id: b.trace_id });
    const st = b.ok ? "OK" : "ERROR";
    spans.push({ trace_id: b.trace_id, span_id: `${b.trace_id}-1`, service: "atlas-web", op: "POST /api/atlas/checkout", ts: b.ts, duration_ms: b.ms, status: st });
    spans.push({ trace_id: b.trace_id, span_id: `${b.trace_id}-2`, parent: `${b.trace_id}-1`, service: "checkout", op: "authorize payment", ts: b.ts, duration_ms: Math.max(1, b.ms - 2), status: st });
    spans.push({ trace_id: b.trace_id, span_id: `${b.trace_id}-3`, parent: `${b.trace_id}-2`, service: "payment-gateway", op: `POST ${b.route}`, ts: b.ts, duration_ms: Math.max(1, b.ms - 5), status: b.status === 404 ? "ERROR" : st });
  }
  logs.sort((a, b) => a.ts.localeCompare(b.ts));
  // Release history as change records: each difference from the previous release.
  const changes: ChangeRecord[] = [];
  const asc = [...rels].reverse();
  for (let i = 1; i < asc.length; i++) {
    const a = asc[i - 1];
    const b = asc[i];
    const kaval = b.by.startsWith("Kaval");
    if (a.routes.checkout !== b.routes.checkout)
      changes.push({ ts: b.at, service: "checkout", kind: "config", detail: `release ${b.id}: payment route checkout=${b.routes.checkout}`, previous: `release ${a.id}: checkout=${a.routes.checkout}`, by_kaval: kaval });
    if (a.help_label !== b.help_label)
      changes.push({ ts: b.at, service: "atlas-web", kind: "deploy", detail: `release ${b.id}: storefront help link label "${a.help_label}" -> "${b.help_label}"`, previous: `release ${a.id}`, by_kaval: kaval });
  }
  const alerts: FiredAlert[] = [];
  const firstBad = series.find((c) => c.checkout.status !== 200);
  if (firstBad) alerts.push({ ts: firstBad.ts, name: "CheckoutSyntheticFailing", service: "checkout", severity: "critical" });
  for (const b of inWindow.filter((x) => !x.ok)) alerts.push({ ts: b.ts, name: "PurchaseFailed", service: "atlas-web", severity: "critical" });
  void tsAt;
  return {
    start,
    step_s: 1,
    points,
    services: SERVICES,
    topology: TOPOLOGY,
    source: "Atlas Travel: synthetic checks every second, purchase logs and traces, release history",
    metrics,
    logs,
    spans,
    events: [],
    changes,
    alerts,
    missing: series.length < 26 ? [{ source: "metric", reason: `only ${series.length} checks so far; 24 are needed for a baseline` }] : [],
  };
}

function atlasAction(v: Verdict, t: Telemetry, release: string): ProposedAction | null {
  if (v.top?.service !== "checkout") return null;
  const ch = [...t.changes].reverse().find((c) => c.service === "checkout" && !c.by_kaval);
  if (!ch) return null;
  const to = ch.previous?.match(/checkout=(\S+)/)?.[1];
  const from = ch.detail.match(/checkout=(\S+)/)?.[1];
  if (!to || !from) return null;
  return {
    id: `A-atlas-route-${release}`,
    title: `Restore the checkout payment route to ${to}`,
    command: `atlas routes restore checkout --to ${to} --expect-release ${release} --dry-run`,
    apply_command: `atlas routes restore checkout --to ${to} --expect-release ${release}`,
    diff: `- "checkout": "${from}"\n+ "checkout": "${to}"`,
    risk: "low",
    reversible: true,
  };
}

/** The rules engine's summary is generic; when the fix is a route restore, say what the
 *  evidence shows (the release's route change and the gateway's 404) in plain words. */
function plainCause(v: Verdict, release: string) {
  const m = v.action?.diff?.match(/^- "checkout": "(.+)"\n\+ "checkout": "(.+)"$/);
  if (!m || !v.top) return;
  v.top.summary = `Release ${release} changed checkout's payment route to ${m[1]}, and the payment gateway answers 404 there. The last working route was ${m[2]}.`;
}

/** Rules first (instant), then Gemini with a short limit. Safe to call twice. */
export async function runInvestigation(id: string): Promise<void> {
  const inc = await getIncident(id);
  if (!inc || inc.rules) return;
  // Wait (up to ~8 s) until the monitor has two failed checks on the running release,
  // so the ranking sees the change, not just one customer's error.
  let data = await atlas.telemetry();
  for (let i = 0; i < 8; i++) {
    const bad = data.checks.filter((c) => c.release === data.release.id && c.checkout.status !== 200).length;
    if (bad >= 2) break;
    await new Promise((r) => setTimeout(r, 1000));
    await atlas.probe().catch(() => {});
    data = await atlas.telemetry();
  }
  const t = atlasTelemetry(data);
  const rel = data.release;
  const history = await pastIncidents().catch(() => []);
  const rules = await investigate(structuredClone(t), { useGemini: false, history });
  rules.action = atlasAction(rules, t, rel.id);
  if (rules.action) rules.action.sig = proposalSig(rules.investigation_id, rules.action);
  plainCause(rules, rel.id);
  rules.stats.alerts_in = Math.max(rules.stats.alerts_in, inc.alerts_in);
  {
    const fresh = (await getIncident(id)) ?? inc;
    fresh.rules = rules;
    fresh.status = rules.action ? "awaiting_approval" : "handed_over";
    fresh.timeline.push({
      ts: now(),
      actor: "Kaval",
      kind: "kaval",
      text: rules.top ? `Rules: ${rules.top.service} broke first (${Math.round(rules.confidence * 100)}%), ${rules.stats.elapsed_ms} ms` : "Rules found no clear first failure. Handed to the on-call engineer.",
    });
    if (!process.env.GEMINI_API_KEY) {
      fresh.gemini_state = "off";
      fresh.gemini_note = "Gemini isn't configured here, so the rules answer stands.";
    }
    await save(fresh);
    await saveInvestigation(rules).catch(() => {});
  }
  if (!process.env.GEMINI_API_KEY) return;
  // Gemini's free tier often answers "503 busy". The rules answer and Approve are already
  // on screen, so keep asking in the background for up to ~40 s before giving up.
  const started = Date.now();
  let g = await investigate(structuredClone(t), { fast: { timeoutMs: Number(process.env.ATLAS_GEMINI_TIMEOUT_MS ?? 8000) }, history });
  while (g.mode !== "gemini" && Date.now() - started < 30_000) {
    const open = await getIncident(id);
    if (!open || open.status === "resolved") return;
    await new Promise((r) => setTimeout(r, 2000));
    g = await investigate(structuredClone(t), { fast: { timeoutMs: Number(process.env.ATLAS_GEMINI_TIMEOUT_MS ?? 8000) }, history });
  }
  const fresh = (await getIncident(id)) ?? inc;
  if (g.mode === "gemini") {
    g.action = atlasAction(g, t, rel.id);
    if (g.action) g.action.sig = proposalSig(g.investigation_id, g.action);
    if (!g.top?.summary) plainCause(g, rel.id);
    g.stats.alerts_in = Math.max(g.stats.alerts_in, fresh.alerts_in);
    fresh.gemini = g;
    fresh.gemini_state = "done";
    fresh.timeline.push({ ts: now(), actor: "Gemini", kind: "kaval", text: `Gemini review: ${g.top?.service ?? "no surviving suspect"} (${Math.round(g.confidence * 100)}%), ${(g.stats.elapsed_ms / 1000).toFixed(1)} s` });
    if (fresh.status === "handed_over" && g.action) fresh.status = "awaiting_approval";
    await saveInvestigation(g).catch(() => {});
  } else {
    fresh.gemini_state = "unavailable";
    fresh.gemini_note = `Gemini didn't answer in time (${g.fallback_reason ?? "unavailable"}). The rules answer stands.`;
  }
  await save(fresh);
}

export function shownVerdict(i: Incident): Verdict | undefined {
  return i.gemini ?? i.rules;
}

// ---------- approve, apply, verify

export async function decide(id: string, person: { name: string }, decision: "approve" | "block" | "reopen"): Promise<{ ok: boolean; error?: string; incident?: Incident }> {
  const inc = await getIncident(id);
  if (!inc) return { ok: false, error: "No such incident." };
  if (decision === "reopen") {
    if (inc.status !== "blocked") return { ok: false, error: "Only a blocked fix can be reopened." };
    inc.status = "awaiting_approval";
    inc.approval = undefined;
    inc.timeline.push({ ts: now(), actor: person.name, kind: "human", text: "Reopened the decision" });
    await save(inc);
    return { ok: true, incident: inc };
  }
  if (inc.status !== "awaiting_approval") return { ok: false, error: `This incident is ${inc.status.replace("_", " ")}, so there is nothing to approve.` };
  const v = shownVerdict(inc);
  const action = v?.action;
  if (!v || !action || action.sig !== proposalSig(v.investigation_id, action)) return { ok: false, error: "The proposed fix failed its signature check." };
  if (decision === "block") {
    inc.status = "blocked";
    inc.approval = { by: person.name, at: now(), decision };
    inc.timeline.push({ ts: now(), actor: person.name, kind: "human", text: `Blocked: ${action.title}. Checkout stays broken.` });
    await save(inc);
    await appendAudit({ investigation_id: v.investigation_id, actor: person.name, kind: "action", decision: "block", detail: `Blocked: ${action.apply_command}` }).catch(() => {});
    return { ok: true, incident: inc };
  }
  const expect = action.apply_command.match(/--expect-release (\S+)/)?.[1] ?? "";
  inc.approval = { by: person.name, at: now(), decision };
  inc.timeline.push({ ts: now(), actor: person.name, kind: "human", text: `Approved: ${action.title}` });
  await appendAudit({ investigation_id: v.investigation_id, actor: person.name, kind: "action", decision: "approve", detail: `Approved: ${action.apply_command}` }).catch(() => {});
  const r = await atlas.restore(expect, person.name).catch((e: Error): { ok: false; reason: string } => ({ ok: false, reason: `Couldn't reach Atlas: ${e.message}` }));
  if (!r.ok) {
    inc.fix_error = r.reason;
    inc.status = "handed_over";
    inc.timeline.push({ ts: now(), actor: "Atlas", kind: "atlas", text: r.reason });
    await save(inc);
    return { ok: false, error: r.reason, incident: inc };
  }
  inc.fix = { at: now(), file: "atlas/config/routes.json", diff: r.diff, before: r.before.id, after: r.after.id, probe: `${r.probe.route} answered ${r.probe.status} in test mode` };
  inc.status = "applied";
  inc.timeline.push({ ts: now(), actor: "Kaval", kind: "kaval", text: `Applied in Atlas: ${r.before.id} → ${r.after.id}. Waiting for the customer to retry.` });
  await save(inc);
  await appendAudit({ investigation_id: v.investigation_id, actor: "kaval", kind: "action", decision: "approve", detail: `Applied in Atlas ${r.before.id} -> ${r.after.id}: ${r.diff.replace(/\n/g, " ")}` }).catch(() => {});
  return { ok: true, incident: inc };
}

/** Called by Atlas's resolve event: a purchase succeeded after the fix. */
async function verify(inc: Incident, d: Record<string, string | number>) {
  if (inc.status !== "applied") return;
  const quote = String(d.quote_id ?? "");
  const failedQuotes = new Set(inc.failed_requests.map((r) => r.quote_id));
  // The customer whose purchase failed must be the one who now succeeds.
  if (failedQuotes.size && !failedQuotes.has(quote)) {
    inc.timeline.push({ ts: now(), actor: "Kaval", kind: "verify", text: `A different quote (${quote}) succeeded. Still waiting for the original customer.` });
    await save(inc);
    return;
  }
  const recent = (await atlas.telemetry()).checks.slice(0, 3).filter((c) => c.checkout.status === 200 && c.issuance.status === 200).length;
  inc.verified = { at: now(), request_id: String(d.request_id ?? ""), quote_id: quote, policy: String(d.policy ?? ""), checks_ok: recent };
  inc.status = "resolved";
  inc.resolved_at = now();
  inc.timeline.push({ ts: now(), actor: "Atlas", kind: "verify", text: `Original customer's retry succeeded · ${d.request_id} · policy ${d.policy}` });
  inc.timeline.push({ ts: now(), actor: "Kaval", kind: "verify", text: `Verified and resolved. ${recent} of the last 3 checks healthy.` });
  await save(inc);
  await del(K.dedup(inc.dedup_key));
  void forwardToPagerDuty("resolve", inc);
}

export async function prevent(id: string, person: { name: string }) {
  const inc = await getIncident(id);
  if (!inc || inc.status !== "resolved") return { ok: false, error: "Resolve the incident first." };
  const r = await atlas.guard(person.name);
  if (!r) return { ok: false, error: "Atlas refused the change." };
  inc.prevent = { at: now(), by: person.name, release: r.id };
  inc.timeline.push({ ts: now(), actor: person.name, kind: "human", text: `Approved the release check (${r.id}): payment routes are tested before any release goes live.` });
  await save(inc);
  return { ok: true, incident: inc };
}

export async function retryBad(id: string, person: { name: string }) {
  const inc = await getIncident(id);
  if (!inc) return { ok: false, error: "No such incident." };
  const r = await atlas.shipBad(person.name);
  inc.retry_bad = r.ok ? { at: now(), blocked: false, reason: `Shipped ${r.release.id}: no release check was on.` } : { at: now(), blocked: true, reason: r.reason };
  inc.timeline.push({ ts: now(), actor: "Atlas", kind: "atlas", text: r.ok ? `The bad release went out again as ${r.release.id}.` : `Bad release blocked. ${r.reason}` });
  await save(inc);
  return { ok: true, incident: inc };
}

export async function reset() {
  const id = (await many([["GET", K.current]]))[0] as string | null;
  const inc = id ? await getIncident(id) : null;
  await atlas.reset();
  await del(K.current, ...(inc ? [K.dedup(inc.dedup_key)] : []));
}
