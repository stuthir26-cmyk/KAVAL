// Change watcher for live clusters. Every 5 s it reads the shop's Deployments and pods
// and records what changed: version (image), a setting (env), a memory or CPU limit, or
// the number of copies. Kubernetes' own rollout history is not enough, because an undo
// keeps the old revision's timestamp, so Kaval keeps its own record with old and new
// values and revision numbers.
//
// It also keeps a short history of ready copies and restarts per service, and turns pod
// states (OOMKilled, CrashLoopBackOff, image pull failures) into events.
//
// Read-only: it only lists objects.

import type { ChangeRecord, K8sEvent } from "../types";
import { loadDoc, saveDoc } from "../store";
import { listDeployments, listPods, NAMESPACE, revisionOf, serviceOfPod, type K8sDeployment, type K8sPod } from "./k8s";

export interface DeploySnap {
  service: string;
  revision?: number;
  replicas: number;
  available: number;
  images: Record<string, string>; // container -> image
  env: Record<string, string>; // "container/KEY" -> value
  mem: Record<string, string>; // container -> memory limit
  cpu: Record<string, string>; // container -> CPU limit
}

export interface Sample {
  ts: number;
  available: Record<string, number>;
  restarts: Record<string, number>;
}

const SECRET_KEY = /pass|secret|token|key|credential/i;
const KEEP_SAMPLES = 360; // 30 minutes at 5 s
const KEEP_CHANGES = 500;
const KEEP_EVENTS = 300;

export function snapOf(d: K8sDeployment): DeploySnap {
  const s: DeploySnap = {
    service: d.metadata.name,
    revision: revisionOf(d),
    replicas: d.spec.replicas ?? 1,
    available: d.status?.availableReplicas ?? 0,
    images: {},
    env: {},
    mem: {},
    cpu: {},
  };
  for (const c of d.spec.template.spec.containers) {
    s.images[c.name] = c.image;
    for (const e of c.env ?? []) {
      s.env[`${c.name}/${e.name}`] = e.value !== undefined ? (SECRET_KEY.test(e.name) ? "(hidden)" : e.value) : "(from a reference)";
    }
    if (c.resources?.limits?.memory) s.mem[c.name] = c.resources.limits.memory;
    if (c.resources?.limits?.cpu) s.cpu[c.name] = c.resources.limits.cpu;
  }
  return s;
}

const one = (rec: Record<string, string>, c: string, multi: boolean) => (multi ? `${c}: ` : "") + (rec[c] ?? "none");

/** Every difference between two snapshots of the same Deployment, as change records. */
export function diffSnaps(prev: DeploySnap, cur: DeploySnap, ts: string): ChangeRecord[] {
  const out: ChangeRecord[] = [];
  const service = cur.service;
  const rev = { from_revision: prev.revision, to_revision: cur.revision };
  const containers = [...new Set([...Object.keys(prev.images), ...Object.keys(cur.images)])];
  const multi = containers.length > 1;
  for (const c of containers) {
    if (prev.images[c] !== cur.images[c]) {
      out.push({ ts, service, kind: "deploy", detail: `image ${one(cur.images, c, multi)}`, previous: `image ${one(prev.images, c, multi)}`, ...rev });
    }
    if (prev.mem[c] !== cur.mem[c]) {
      out.push({ ts, service, kind: "resources", detail: `limits.memory=${cur.mem[c] ?? "none"}`, previous: `limits.memory=${prev.mem[c] ?? "none"}`, ...rev });
    }
    if (prev.cpu[c] !== cur.cpu[c]) {
      out.push({ ts, service, kind: "resources", detail: `limits.cpu=${cur.cpu[c] ?? "none"}`, previous: `limits.cpu=${prev.cpu[c] ?? "none"}`, ...rev });
    }
  }
  for (const k of new Set([...Object.keys(prev.env), ...Object.keys(cur.env)])) {
    if (prev.env[k] === cur.env[k]) continue;
    const name = k.split("/").pop()!;
    out.push({
      ts,
      service,
      kind: "config",
      detail: cur.env[k] === undefined ? `env ${name} unset` : `env ${name}=${cur.env[k]}`,
      previous: prev.env[k] === undefined ? `${name} unset` : `${name}=${prev.env[k]}`,
      ...rev,
    });
  }
  if (prev.replicas !== cur.replicas) {
    out.push({ ts, service, kind: "scale", detail: `replicas=${cur.replicas}`, previous: `replicas=${prev.replicas}`, from_replicas: prev.replicas, to_replicas: cur.replicas });
  }
  return out;
}

/** OOMKilled, crash loops and failed image pulls, read from pod status. */
export function podEvents(pods: K8sPod[], services: string[], seen: Set<string>, nowIso: string): K8sEvent[] {
  const out: K8sEvent[] = [];
  for (const p of pods) {
    const service = serviceOfPod(p, services);
    if (!service) continue;
    for (const cs of p.status?.containerStatuses ?? []) {
      const last = cs.lastState?.terminated;
      if (last?.reason === "OOMKilled") {
        const key = `${p.metadata.name}/${cs.name}/oom/${cs.restartCount}`;
        if (!seen.has(key)) {
          seen.add(key);
          out.push({ ts: last.finishedAt ?? nowIso, object: `pod/${p.metadata.name}`, service, reason: "OOMKilled", message: `Container ${cs.name} was killed for using more memory than its limit (restart ${cs.restartCount}).` });
        }
      }
      const waiting = cs.state?.waiting?.reason;
      if (waiting && /CrashLoopBackOff|ImagePullBackOff|ErrImagePull/.test(waiting)) {
        const reason = waiting === "CrashLoopBackOff" ? "BackOff" : waiting;
        const key = `${p.metadata.name}/${cs.name}/${reason}/${cs.restartCount}`;
        if (!seen.has(key)) {
          seen.add(key);
          out.push({ ts: nowIso, object: `pod/${p.metadata.name}`, service, reason, message: `Container ${cs.name} is waiting: ${waiting}.` });
        }
      }
    }
  }
  return out;
}

export function restartsBy(pods: K8sPod[], services: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of pods) {
    const svc = serviceOfPod(p, services);
    if (!svc) continue;
    out[svc] = (out[svc] ?? 0) + (p.status?.containerStatuses ?? []).reduce((a, c) => a + c.restartCount, 0);
  }
  return out;
}

// ---- the running watcher (one per server process)

interface WatcherState {
  running: boolean;
  timer?: ReturnType<typeof setInterval>;
  snaps: Map<string, DeploySnap>;
  samples: Sample[];
  changes: ChangeRecord[];
  events: K8sEvent[];
  seenPodEvents: Set<string>;
  expectKaval: { service: string; until: number }[];
  lastPoll?: number;
  lastError?: string;
  loaded: boolean;
}

const g = globalThis as unknown as { __kavalWatcher?: WatcherState };
const W: WatcherState = (g.__kavalWatcher ??= {
  running: false,
  snaps: new Map(),
  samples: [],
  changes: [],
  events: [],
  seenPodEvents: new Set(),
  expectKaval: [],
  loaded: false,
});

/** Called just before Kaval applies an approved fix, so that change is labelled as Kaval's own. */
export function expectKavalChange(service: string, ms = 30000) {
  W.expectKaval.push({ service, until: Date.now() + ms });
}

export async function pollOnce(services?: string[], now = Date.now()): Promise<ChangeRecord[]> {
  if (!W.loaded) {
    W.changes = (await loadDoc<ChangeRecord[]>("changes")) ?? [];
    W.loaded = true;
  }
  const [deps, pods] = await Promise.all([listDeployments(), listPods()]);
  const names = services ?? deps.map((d) => d.metadata.name);
  const ts = new Date(now).toISOString();
  const fresh: ChangeRecord[] = [];
  const sample: Sample = { ts: now, available: {}, restarts: restartsBy(pods, names) };
  W.expectKaval = W.expectKaval.filter((e) => e.until > now);
  for (const d of deps) {
    const cur = snapOf(d);
    sample.available[cur.service] = cur.available;
    const prev = W.snaps.get(cur.service);
    if (prev) {
      // The controller can bump the revision a moment after the template changes.
      if (cur.revision !== prev.revision) {
        for (const c of W.changes) if (c.service === cur.service && c.to_revision === prev.revision && c.from_revision === prev.revision) c.to_revision = cur.revision;
      }
      for (const c of diffSnaps(prev, cur, ts)) {
        if (W.expectKaval.some((e) => e.service === c.service)) c.by_kaval = true;
        fresh.push(c);
      }
    }
    W.snaps.set(cur.service, cur);
  }
  W.samples.push(sample);
  if (W.samples.length > KEEP_SAMPLES) W.samples.splice(0, W.samples.length - KEEP_SAMPLES);
  W.events.push(...podEvents(pods, names, W.seenPodEvents, ts));
  if (W.events.length > KEEP_EVENTS) W.events.splice(0, W.events.length - KEEP_EVENTS);
  if (fresh.length) {
    W.changes.push(...fresh);
    if (W.changes.length > KEEP_CHANGES) W.changes.splice(0, W.changes.length - KEEP_CHANGES);
    await saveDoc("changes", W.changes);
  }
  W.lastPoll = now;
  W.lastError = undefined;
  return fresh;
}

export function startWatcher(intervalMs = 5000) {
  if (W.running) return;
  W.running = true;
  const tick = () =>
    pollOnce().catch((e) => {
      W.lastError = (e as Error).message.slice(0, 200);
    });
  void tick();
  W.timer = setInterval(tick, intervalMs);
  W.timer.unref?.();
}

export function watcherStatus() {
  return { running: W.running, namespace: NAMESPACE(), last_poll: W.lastPoll ? new Date(W.lastPoll).toISOString() : null, error: W.lastError ?? null, changes: W.changes.length };
}

export function currentSnap(service: string): DeploySnap | undefined {
  return W.snaps.get(service);
}

export function recentChanges(sinceMs: number, untilMs = Date.now()): ChangeRecord[] {
  return W.changes.filter((c) => {
    const t = Date.parse(c.ts);
    return t >= sinceMs && t <= untilMs;
  });
}

export function recentEvents(sinceMs: number, untilMs = Date.now()): K8sEvent[] {
  return W.events.filter((e) => {
    const t = Date.parse(e.ts);
    return t >= sinceMs && t <= untilMs;
  });
}

/** Watcher samples on Kaval's grid: the last sample at or before each step. */
export function watcherSeries(service: string, metric: "available" | "restarts", startMs: number, stepS: number, points: number): (number | null)[] | null {
  if (!W.samples.some((s) => s[metric][service] !== undefined)) return null;
  const out: (number | null)[] = [];
  let j = 0;
  let last: number | null = null;
  for (let i = 0; i < points; i++) {
    const at = startMs + i * stepS * 1000;
    while (j < W.samples.length && W.samples[j].ts <= at) {
      const v = W.samples[j][metric][service];
      if (v !== undefined) last = v;
      j++;
    }
    out.push(W.samples[0] && W.samples[0].ts <= at ? last : null);
  }
  return out;
}
