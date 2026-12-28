// The live incident loop: alert -> investigation (automatic) -> approval -> real fix ->
// recovery check. One incident per outage: repeat alerts fold into the open incident.
//
//   open -> investigating -> awaiting_approval -> applying -> checking -> recovered
//                         \-> handed_over (no safe fix)          \-> not_recovered (offer undo)
//
// Everything is saved (full verdicts too), and timers resume after a restart.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { NEVER_NORMAL_ERROR_RATE } from "../analysis";
import { checkPolicy, liveModeProblem, proposalSig } from "../actions";
import { investigate } from "../investigate";
import { collectLiveTelemetry, configuredStack, promBatchQueries } from "../sources/live";
import { appendAudit, loadDoc, pastIncidents, saveDoc, saveInvestigation } from "../store";
import type { ProposedAction, Verdict } from "../types";
import { startCodeFix } from "./codefix";
import { kubectl, NAMESPACE, revisionOf, type K8sDeployment } from "./k8s";
import { expectKavalChange, startWatcher } from "./watcher";

const run = promisify(execFile);

export type IncidentState =
  | "open"
  | "investigating"
  | "awaiting_approval"
  | "handed_over"
  | "applying"
  | "checking"
  | "recovered"
  | "not_recovered"
  | "failed"
  | "closed";

export const CLOSED: IncidentState[] = ["recovered", "failed", "closed"];

export interface IncidentAlert {
  name: string;
  service: string;
  summary?: string;
  first_at: string;
  last_at: string;
  status: "firing" | "resolved";
  count: number;
}

export interface Incident {
  id: string;
  source: "live" | "recorded";
  state: IncidentState;
  title: string;
  alerts: IncidentAlert[];
  times: {
    alert_at: string;
    investigate_at?: string;
    verdict_at?: string;
    approved_at?: string;
    applied_at?: string;
    recovered_at?: string;
    closed_at?: string;
  };
  investigation_id?: string;
  verdict?: Pick<Verdict, "top" | "confidence" | "mode" | "fallback_reason"> & { evidence_count: number; elapsed_ms: number };
  action?: ProposedAction | null;
  approval?: { by: string; at: string };
  apply?: { dry_run?: string; output?: string; error?: string; before_replicas?: number; before_revision?: number; after_revision?: number };
  /** The user-facing service whose error rate we follow, and its error rate over time. */
  watch?: { service: string; metric: "error_rate" | "p95_ms"; baseline: number; points: { ts: string; v: number | null }[] };
  recovery?: { status: "checking" | "recovered" | "not_recovered"; normal_since?: string; recovered_in_s?: number; note?: string };
  undo?: { command: string; by?: string; at?: string; output?: string; error?: string };
  log: { ts: string; text: string }[];
}

const KEEP = 60;
const FOLD_MS = 30 * 60 * 1000;
const delayS = () => Number(process.env.KAVAL_INVESTIGATE_DELAY_S ?? 45);
const RECOVER_MS = () => Number(process.env.KAVAL_RECOVER_S ?? 60) * 1000;
const GIVE_UP_MS = () => Number(process.env.KAVAL_GIVE_UP_S ?? 180) * 1000;

interface LoopState {
  loaded: boolean;
  incidents: Incident[];
  timers: Map<string, ReturnType<typeof setTimeout>>;
  started: boolean;
}
const g = globalThis as unknown as { __kavalLoop?: LoopState };
const L: LoopState = (g.__kavalLoop ??= { loaded: false, incidents: [], timers: new Map(), started: false });

const now = () => new Date().toISOString();
const say = (inc: Incident, text: string) => inc.log.push({ ts: now(), text });

async function persist() {
  L.incidents.sort((a, b) => b.times.alert_at.localeCompare(a.times.alert_at));
  if (L.incidents.length > KEEP) L.incidents.length = KEEP;
  await saveDoc("incidents", L.incidents);
}

export async function loadIncidents(): Promise<Incident[]> {
  if (!L.loaded) {
    L.incidents = (await loadDoc<Incident[]>("incidents")) ?? [];
    L.loaded = true;
  }
  return L.incidents;
}

export function getIncident(id: string): Incident | undefined {
  return L.incidents.find((i) => i.id === id);
}

/** Starts the watcher and resumes unfinished incidents. Safe to call many times. */
export async function startLiveLoop() {
  if (L.started || process.env.KAVAL_LIVE !== "true") return;
  L.started = true;
  startWatcher();
  await loadIncidents();
  for (const inc of L.incidents) {
    if (inc.state === "open" || inc.state === "investigating") schedule(inc.id, 5000, () => runInvestigation(inc.id));
    if (inc.state === "checking") schedule(inc.id, 5000, () => recoveryTick(inc.id));
  }
}

function schedule(id: string, ms: number, fn: () => Promise<void>) {
  clearTimeout(L.timers.get(id));
  const t = setTimeout(() => {
    L.timers.delete(id);
    fn().catch((e) => console.error(`kaval incident ${id}:`, e));
  }, ms);
  t.unref?.();
  L.timers.set(id, t);
}

// ---- 1. alerts in

interface AmAlert {
  status?: string;
  labels?: Record<string, string>;
  annotations?: Record<string, string>;
  startsAt?: string;
}

export function alertService(a: AmAlert): string {
  const l = a.labels ?? {};
  return l.service_name ?? l.k8s_deployment_name ?? l.deployment ?? l.service ?? "unknown";
}

/** Takes an Alertmanager webhook body. Returns the incident it opened or folded into. */
export async function receiveAlerts(body: { alerts?: AmAlert[] }): Promise<{ incident: Incident | null; folded: boolean }> {
  await loadIncidents();
  const firing = (body.alerts ?? []).filter((a) => a.status !== "resolved");
  const resolved = (body.alerts ?? []).filter((a) => a.status === "resolved");
  const t = Date.now();
  let open = L.incidents.find((i) => !CLOSED.includes(i.state) && t - Date.parse(i.times.alert_at) < FOLD_MS);

  for (const a of resolved) {
    const hit = open?.alerts.find((x) => x.name === a.labels?.alertname && x.service === alertService(a));
    if (hit) {
      hit.status = "resolved";
      hit.last_at = now();
    }
  }
  if (!firing.length) {
    await persist();
    return { incident: open ?? null, folded: true };
  }

  const folded = !!open;
  if (!open) {
    open = {
      id: `INC-${new Date().toISOString().slice(5, 16).replace(/[-:T]/g, "")}-${Math.random().toString(36).slice(2, 6)}`,
      source: "live",
      state: "open",
      title: "",
      alerts: [],
      times: { alert_at: now() },
      log: [],
    };
    L.incidents.unshift(open);
    say(open, `Alert received. Kaval will start investigating in ${delayS()} s, once enough data exists.`);
    schedule(open.id, delayS() * 1000, () => runInvestigation(open!.id));
  }
  for (const a of firing) {
    const name = a.labels?.alertname ?? "Alert";
    const service = alertService(a);
    const hit = open.alerts.find((x) => x.name === name && x.service === service);
    if (hit) {
      hit.count++;
      hit.last_at = now();
      hit.status = "firing";
    } else {
      open.alerts.push({ name, service, summary: a.annotations?.summary?.slice(0, 200), first_at: a.startsAt ?? now(), last_at: now(), status: "firing", count: 1 });
      if (folded) say(open, `Another alert joined this incident: ${name} on ${service}.`);
    }
  }
  open.title = titleFor(open);
  await persist();
  return { incident: open, folded };
}

function titleFor(inc: Incident): string {
  const svcs = [...new Set(inc.alerts.map((a) => a.service))];
  const names = [...new Set(inc.alerts.map((a) => a.name))];
  return `${names.join(", ")} on ${svcs.slice(0, 3).join(", ")}${svcs.length > 3 ? ` and ${svcs.length - 3} more` : ""}`;
}

// ---- 2. investigation, without a click

async function runInvestigation(id: string) {
  const inc = getIncident(id);
  if (!inc || !["open", "investigating"].includes(inc.state)) return;
  inc.state = "investigating";
  inc.times.investigate_at = now();
  say(inc, "Collecting the last 10 minutes of metrics, logs, traces and changes.");
  await persist();
  try {
    const t = await collectLiveTelemetry({ stack: configuredStack() });
    await saveDoc(`telemetry:${inc.id}`, t); // the exact window, so drills can be saved as recorded incidents
    const alertText = inc.alerts.map((a) => `${a.name} on ${a.service}${a.summary ? `: ${a.summary}` : ""}`).join("; ");
    const v = await investigate(t, { alertText, history: await pastIncidents() });
    v.scenario_id = inc.id;
    if (v.action) v.action.sig = proposalSig(v.investigation_id, v.action);
    await saveInvestigation(v);

    inc.investigation_id = v.investigation_id;
    inc.verdict = { top: v.top, confidence: v.confidence, mode: v.mode, fallback_reason: v.fallback_reason, evidence_count: v.evidence.length, elapsed_ms: v.stats.elapsed_ms };
    inc.action = v.action;
    inc.times.verdict_at = now();

    // Follow the service the shopper feels: the first alerted one with an error alert.
    const errAlert = inc.alerts.find((a) => /Error/i.test(a.name) && t.services.includes(a.service));
    const slow = inc.alerts.find((a) => /Slow/i.test(a.name) && t.services.includes(a.service));
    const svc = errAlert?.service ?? slow?.service ?? v.top?.service ?? inc.alerts[0]?.service;
    const metric = !errAlert && slow ? "p95_ms" : "error_rate";
    const series = (t.metrics[svc]?.[metric] ?? []) as (number | null)[];
    const base = series.slice(0, 24).filter((x): x is number => typeof x === "number" && (metric !== "error_rate" || x <= NEVER_NORMAL_ERROR_RATE));
    inc.watch = {
      service: svc,
      metric,
      baseline: base.length ? base.reduce((a, b) => a + b, 0) / base.length : 0,
      points: series.slice(-16).map((v2, i, arr) => ({ ts: new Date(Date.parse(t.start) + (t.points - arr.length + i) * t.step_s * 1000).toISOString(), v: v2 })),
    };

    if (v.action && checkPolicy(v.action.apply_command).ok) {
      inc.state = "awaiting_approval";
      say(inc, `Verdict: ${v.top?.service ?? "no single cause"} (${Math.round(v.confidence * 100)}% confidence). Proposed fix waits for an approver.`);
    } else {
      inc.state = "handed_over";
      say(inc, v.top ? `Verdict: ${v.top.service} (${v.top.cause_type.replace("_", " ")}). No recent change that is safe to undo, so Kaval proposes no fix and hands over to a person.` : "No service could be named with evidence. Handed over to a person.");
    }
    // A bad release also gets a lasting fix, written while the person decides on the undo.
    if (v.top && v.mode === "gemini") await startCodeFix(inc.id, v.top.service, t).catch((e) => say(inc, `No code fix: ${(e as Error).message.slice(0, 200)}`));
  } catch (e) {
    inc.state = "failed";
    say(inc, `Investigation failed: ${(e as Error).message.slice(0, 300)}`);
  }
  await persist();
}

// ---- 3. approval and the real fix

export type ApproveResult = { ok: true; incident: Incident } | { ok: false; status: number; error: string; incident?: Incident };

export async function approveIncident(id: string, by: string, execute = kubectl): Promise<ApproveResult> {
  async function deployment(name: string): Promise<K8sDeployment> {
    return JSON.parse(await execute(["get", `deployment/${name}`, "-n", NAMESPACE(), "-o", "json"]));
  }
  const problem = liveModeProblem();
  if (problem) return { ok: false, status: 503, error: problem };
  await loadIncidents();
  const inc = getIncident(id);
  if (!inc) return { ok: false, status: 404, error: "No such incident." };
  if (inc.state === "applying") return { ok: false, status: 409, error: `Already being approved by ${inc.approval?.by ?? "someone else"}. An approval works once.`, incident: inc };
  if (inc.state !== "awaiting_approval" || !inc.action) {
    return { ok: false, status: 409, error: inc.approval ? `Already approved by ${inc.approval.by}. An approval works once.` : `Nothing to approve: the incident is ${inc.state.replace("_", " ")}.`, incident: inc };
  }
  const action = inc.action;
  if (!inc.investigation_id || proposalSig(inc.investigation_id, action) !== action.sig) return { ok: false, status: 409, error: "This is not the fix Kaval proposed." };
  const policy = checkPolicy(action.apply_command);
  if (!policy.ok) return { ok: false, status: 403, error: policy.reason };

  // Take the lock before any await. The check above and this step run in one go, so a second
  // approval that arrives while we wait on kubectl finds "applying" and is refused.
  inc.state = "applying";
  inc.approval = { by, at: now() };
  inc.times.approved_at = inc.approval.at;

  // Give the lock back and say why, so an approver can see the reason and try again.
  const release = async (status: number, error: string): Promise<ApproveResult> => {
    inc.state = "awaiting_approval";
    inc.approval = undefined;
    inc.times.approved_at = undefined;
    say(inc, `${by}'s approval did not go through: ${error}`);
    await persist();
    return { ok: false, status, error, incident: inc };
  };

  // Refuse if someone changed the service after Kaval proposed the fix.
  const target = action.target;
  let before: K8sDeployment | undefined;
  if (target) {
    try {
      before = await deployment(target.deployment);
    } catch (e) {
      return release(502, `Could not read ${target.deployment} from the cluster: ${(e as Error).message.slice(0, 200)}`);
    }
    const rev = revisionOf(before);
    if (target.revision !== undefined && rev !== target.revision) {
      await appendAudit({ investigation_id: inc.investigation_id ?? inc.id, actor: "policy", kind: "action", decision: "apply_refused", detail: `${target.deployment} changed since the proposal (revision ${target.revision} -> ${rev}). Investigate again.` });
      return release(409, `${target.deployment} changed after Kaval proposed this fix (revision ${target.revision} is now ${rev}). Kaval will not apply a stale fix.`);
    }
    if (target.replicas !== undefined && (before.spec.replicas ?? 1) !== target.replicas) {
      return release(409, `${target.deployment} now has ${before.spec.replicas} copies, not ${target.replicas}. Kaval will not apply a stale fix.`);
    }
  }

  say(inc, `${by} approved: ${action.apply_command}`);
  await appendAudit({ investigation_id: inc.investigation_id ?? inc.id, actor: by, kind: "action", decision: "approve", detail: `Approved: ${action.apply_command}` });
  await persist();

  const args = action.apply_command.split(" ").slice(1); // the allowlist guarantees plain kubectl, no shell
  inc.apply = before ? { before_replicas: before.spec.replicas ?? 1, before_revision: revisionOf(before) } : {};
  try {
    const dry = await execute([...args, "--dry-run=server"], 20000);
    inc.apply.dry_run = dry.trim().slice(0, 600);
    say(inc, `Trial run passed: ${inc.apply.dry_run || "ok"}`);
    if (target) expectKavalChange(target.deployment);
    const real = await execute(args, 20000);
    inc.apply.output = real.trim().slice(0, 600);
    inc.times.applied_at = now();
    if (target) {
      const after = await deployment(target.deployment).catch(() => null);
      inc.apply.after_revision = after ? revisionOf(after) : undefined;
    }
    inc.state = "checking";
    inc.recovery = { status: "checking" };
    say(inc, `Applied. Checking recovery: ${Math.round(RECOVER_MS() / 1000)} s of normal ${inc.watch?.metric === "p95_ms" ? "response times" : "error rate"} counts as recovered.`);
    await appendAudit({ investigation_id: inc.investigation_id ?? inc.id, actor: "kaval", kind: "action", decision: "approve", detail: `Applied after approval by ${by}: ${action.apply_command}` });
    schedule(inc.id, 5000, () => recoveryTick(inc.id));
  } catch (e) {
    inc.state = "failed";
    inc.apply.error = ((e as { stderr?: string }).stderr || (e as Error).message).slice(0, 600);
    say(inc, `The cluster refused the fix: ${inc.apply.error}`);
    await appendAudit({ investigation_id: inc.investigation_id ?? inc.id, actor: "kaval", kind: "action", decision: "apply_refused", detail: `kubectl failed: ${inc.apply.error}` });
  }
  await persist();
  return { ok: true, incident: inc };
}

export async function blockIncident(id: string, by: string, note: string): Promise<ApproveResult> {
  await loadIncidents();
  const inc = getIncident(id);
  if (!inc) return { ok: false, status: 404, error: "No such incident." };
  if (inc.state !== "awaiting_approval") return { ok: false, status: 409, error: `Nothing to block: the incident is ${inc.state.replace("_", " ")}.` };
  inc.state = "handed_over";
  say(inc, `${by} blocked the fix${note ? `: ${note}` : ""}. Handed over to a person.`);
  await appendAudit({ investigation_id: inc.investigation_id ?? inc.id, actor: by, kind: "action", decision: "block", detail: `Blocked: ${inc.action?.apply_command}. ${note}`.trim() });
  await persist();
  return { ok: true, incident: inc };
}

export async function closeIncident(id: string, by: string): Promise<ApproveResult> {
  await loadIncidents();
  const inc = getIncident(id);
  if (!inc) return { ok: false, status: 404, error: "No such incident." };
  if (CLOSED.includes(inc.state)) return { ok: false, status: 409, error: "Already closed." };
  clearTimeout(L.timers.get(id));
  inc.state = "closed";
  inc.times.closed_at = now();
  say(inc, `${by} closed the incident.`);
  await persist();
  return { ok: true, incident: inc };
}

// ---- 4. recovery check

async function promInstant(query: string): Promise<Map<string, number>> {
  const base = (process.env.PROM_URL ?? "").replace(/\/+$/, "");
  const r = await fetch(`${base}/api/v1/query?query=${encodeURIComponent(query)}`, { signal: AbortSignal.timeout(5000) });
  if (!r.ok) throw new Error(`Prometheus replied HTTP ${r.status}`);
  const j = (await r.json()) as { data?: { result?: { metric: Record<string, string>; value: [number, string] }[] } };
  const out = new Map<string, number>();
  for (const s of j.data?.result ?? []) {
    const k = Object.values(s.metric)[0];
    if (k) out.set(k, Number(s.value[1]));
  }
  return out;
}

/** Normal = error rate under 5% (and near its baseline), or p95 under twice its baseline. */
export function isNormal(metric: "error_rate" | "p95_ms", v: number | null, baseline: number): boolean {
  if (v === null || !Number.isFinite(v)) return false;
  return metric === "error_rate" ? v <= Math.max(0.05, baseline * 2) : v <= Math.max(baseline * 2, baseline + 100);
}

/**
 * The command that takes back Kaval's own fix, or null if there is no useful one.
 * Scaling creates no new revision, so its undo restores the copy count instead. Going back
 * to 0 copies would switch the service off again, so that is never offered.
 */
function undoCommand(inc: Incident): string | null {
  const dep = inc.action?.target?.deployment;
  if (!dep || !inc.apply) return null;
  const { before_replicas: copies, before_revision: before, after_revision: after } = inc.apply;
  const scaledTo = inc.action!.apply_command.match(/^kubectl scale .*--replicas=(\d+)/)?.[1];
  if (scaledTo) return copies && copies !== Number(scaledTo) ? `kubectl scale deployment/${dep} --replicas=${copies} -n ${NAMESPACE()}` : null;
  return before && before !== after ? `kubectl rollout undo deployment/${dep} --to-revision=${before} -n ${NAMESPACE()}` : null;
}

/** Error rate now, or null when unknown. The 30 s window reacts faster; the 1 min window fills its gaps. */
export async function currentErrorRate(service: string): Promise<number | null> {
  const q = promBatchQueries(configuredStack(), NAMESPACE()).error_rate[0];
  return (await promInstant(q.replaceAll("[1m]", "[30s]"))).get(service) ?? (await promInstant(q)).get(service) ?? null;
}

export async function recoveryTick(id: string) {
  const inc = getIncident(id);
  if (!inc || inc.state !== "checking" || !inc.watch || !inc.times.applied_at) return;
  const w = inc.watch;
  let v: number | null = null;
  try {
    // A healthy service with traffic reports a real 0, so no number means "unknown", never 0%.
    // The 30 s window reacts faster but can miss a late sample; then the 1 min window decides.
    const q = promBatchQueries(configuredStack(), NAMESPACE())[w.metric][0];
    v = (await promInstant(q.replaceAll("[1m]", "[30s]"))).get(w.service) ?? (await promInstant(q)).get(w.service) ?? null;
  } catch {
    v = null;
  }
  const ts = now();
  w.points.push({ ts, v: v === null ? null : +v.toFixed(4) });
  if (w.points.length > 120) w.points.splice(0, w.points.length - 120);
  const rec = (inc.recovery ??= { status: "checking" });
  if (isNormal(w.metric, v, w.baseline)) {
    rec.normal_since ??= ts;
  } else {
    rec.normal_since = undefined;
  }
  const applied = Date.parse(inc.times.applied_at);
  if (rec.normal_since && Date.now() - Date.parse(rec.normal_since) >= RECOVER_MS()) {
    rec.status = "recovered";
    rec.recovered_in_s = Math.round((Date.parse(rec.normal_since) - applied) / 1000);
    inc.state = "recovered";
    inc.times.recovered_at = ts;
    say(inc, `Recovered: ${w.service} back to normal ${rec.recovered_in_s} s after the fix, and stayed normal for ${Math.round(RECOVER_MS() / 1000)} s.`);
    await appendAudit({ investigation_id: inc.investigation_id ?? inc.id, actor: "kaval", kind: "action", decision: "approve", detail: `Recovery confirmed for ${inc.id}: ${rec.recovered_in_s} s after the fix.` });
  } else if (Date.now() - applied >= GIVE_UP_MS()) {
    rec.status = "not_recovered";
    inc.state = "not_recovered";
    const undo = undoCommand(inc);
    if (undo) inc.undo = { command: undo };
    const after = `${Math.round(GIVE_UP_MS() / 1000)} s after the fix`;
    rec.note = v === null ? `Could not confirm recovery ${after}: no monitoring data for ${w.service}.` : `Not back to normal ${after}.`;
    say(inc, `${rec.note} ${inc.undo ? "Kaval offers to undo its own fix." : "There is no useful undo, so a person needs to take over."}`);
  } else {
    schedule(id, 5000, () => recoveryTick(id));
  }
  await persist();
}

export async function undoKavalFix(id: string, by: string): Promise<ApproveResult> {
  await loadIncidents();
  const inc = getIncident(id);
  if (!inc?.undo || inc.undo.at) return { ok: false, status: 409, error: "There is no fix to undo." };
  const policy = checkPolicy(inc.undo.command);
  if (!policy.ok) return { ok: false, status: 403, error: policy.reason };
  const args = inc.undo.command.split(" ").slice(1);
  inc.undo.by = by;
  inc.undo.at = now();
  try {
    await run("kubectl", [...args, "--dry-run=server"], { timeout: 20000 });
    if (inc.action?.target) expectKavalChange(inc.action.target.deployment);
    inc.undo.output = (await run("kubectl", args, { timeout: 20000 })).stdout.trim().slice(0, 400);
    inc.state = "handed_over";
    say(inc, `${by} undid Kaval's fix. Handed over to a person.`);
    await appendAudit({ investigation_id: inc.investigation_id ?? inc.id, actor: by, kind: "action", decision: "approve", detail: `Undid Kaval's fix: ${inc.undo.command}` });
  } catch (e) {
    inc.undo.error = (e as Error).message.slice(0, 400);
  }
  await persist();
  return { ok: true, incident: inc };
}

/** Demo: shows the cluster itself refuses a delete from Kaval's account (server-side dry run, changes nothing). */
export async function proveLimits(): Promise<{ command: string; refused: boolean; output: string }> {
  const command = `kubectl delete deployment/payment -n ${NAMESPACE()} --dry-run=server`;
  try {
    const r = await run("kubectl", command.split(" ").slice(1), { timeout: 10000 });
    return { command, refused: false, output: r.stdout.trim() };
  } catch (e) {
    return { command, refused: true, output: ((e as { stderr?: string }).stderr || (e as Error).message).trim().slice(0, 400) };
  }
}
