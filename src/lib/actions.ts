// Proposed remediation and the safety policy around it.
// Kaval never runs anything on its own. It proposes one runbook step as a
// server-side dry run; a human must approve, and the policy below blocks
// anything outside a small allowlist even after approval.

import { createHash, createHmac } from "node:crypto";
import { reversibleChange } from "./changes";
import type { CauseType, ProposedAction, Telemetry } from "./types";

const NS = process.env.KAVAL_NAMESPACE || "default";

function chaosName(detail: string): { kind: string; name: string } | null {
  const m = detail.match(/^(NetworkChaos|StressChaos)\s+([\w-]+)/);
  return m ? { kind: m[1].toLowerCase(), name: m[2] } : null;
}

/** `onset` is when this service first looked abnormal; without it, the end of the window is used. */
export function proposeAction(service: string, cause: CauseType, t: Telemetry, onset?: string): ProposedAction | null {
  const change = reversibleChange(t.changes, service, Date.parse(onset ?? "") || Date.parse(t.start) + t.points * t.step_s * 1000, t.changes_marked);
  const dep = `deployment/${service}`;
  const mk = (title: string, args: string, diff: string, risk: ProposedAction["risk"] = "low"): ProposedAction => ({
    id: `A-${service}-${cause}`,
    title,
    command: `kubectl ${args} -n ${NS} --dry-run=server -o yaml`,
    apply_command: `kubectl ${args} -n ${NS}`,
    diff,
    risk,
    reversible: true,
  });

  // Live clusters: the watcher recorded the exact revision and copy count before the change.
  if (change?.kind === "scale" && change.from_replicas !== undefined) {
    const n = Math.max(1, change.from_replicas);
    const a = mk(`Scale ${service} back to ${n} cop${n === 1 ? "y" : "ies"}`, `scale ${dep} --replicas=${n}`, `- replicas: ${change.to_replicas ?? 0}\n+ replicas: ${n}`);
    return { ...a, target: { namespace: NS, deployment: service, replicas: change.to_replicas } };
  }
  if (change && change.from_revision !== undefined && change.kind !== "chaos") {
    const a = mk(
      `Undo ${service} to revision ${change.from_revision}, before this change`,
      `rollout undo ${dep} --to-revision=${change.from_revision}`,
      `- ${change.detail}\n+ ${change.previous ?? `revision ${change.from_revision}`}`,
      change.kind === "resources" ? "medium" : "low",
    );
    return { ...a, target: { namespace: NS, deployment: service, revision: change.to_revision } };
  }
  if (change?.kind === "chaos") {
    const c = chaosName(change.detail);
    if (c) return mk(`Remove the injected ${c.kind} "${c.name}"`, `delete ${c.kind} ${c.name}`, `- ${change.detail}`);
  }
  if (change?.kind === "deploy") {
    return mk(`Roll back ${service} to the previous image`, `rollout undo ${dep}`, `- ${change.detail}\n+ ${change.previous ?? "previous revision"}`);
  }
  if (change?.kind === "config" && change.previous) {
    const now = change.detail.match(/env\s+(\w+)=(\S+)/);
    const prev = change.previous.match(/(\w+)=(\S+)/);
    if (now && prev && now[1] === prev[1]) {
      return mk(`Restore ${prev[1]} on ${service}`, `set env ${dep} ${prev[1]}=${prev[2]}`, `- ${now[1]}=${now[2]}\n+ ${prev[1]}=${prev[2]}`);
    }
    if (/replicas/.test(change.detail)) {
      const n = change.previous.match(/replicas=(\d+)/)?.[1] ?? "1";
      return mk(`Scale ${service} back to ${n} replica(s)`, `scale ${dep} --replicas=${n}`, `- replicas: 0\n+ replicas: ${n}`);
    }
    const mem = change.previous.match(/limits\.memory=(\w+)/);
    if (mem) {
      return mk(`Restore ${service} memory limit to ${mem[1]}`, `set resources ${dep} --limits=memory=${mem[1]}`, `- ${change.detail}\n+ limits.memory: ${mem[1]}`, "medium");
    }
    if (/AD_CONTEXT_V2|unset/.test(change.previous)) {
      const key = change.detail.match(/env\s+(\w+)=/)?.[1];
      if (key) return mk(`Unset the ${key} flag on ${service}`, `set env ${dep} ${key}-`, `- ${key}=…\n+ (unset)`);
    }
  }
  if (cause === "crash") {
    return mk(`Restart ${service} pods`, `rollout restart ${dep}`, `+ spec.template.metadata.annotations.kubectl.kubernetes.io/restartedAt`, "medium");
  }
  return null;
}

// ---- policy

const ALLOWED: RegExp[] = [
  /^kubectl rollout (undo|restart) deployment\/[a-z0-9-]+ -n [a-z0-9-]+$/,
  /^kubectl rollout undo deployment\/[a-z0-9-]+ --to-revision=[1-9]\d{0,5} -n [a-z0-9-]+$/,
  /^kubectl set env deployment\/[a-z0-9-]+ [A-Z0-9_]+(=[\w.:\-/]+|-) -n [a-z0-9-]+$/,
  /^kubectl set resources deployment\/[a-z0-9-]+ --limits=memory=\d+(Mi|Gi) -n [a-z0-9-]+$/,
  /^kubectl scale deployment\/[a-z0-9-]+ --replicas=[1-9]\d? -n [a-z0-9-]+$/,
  /^kubectl delete (networkchaos|stresschaos) [a-z0-9-]+ -n [a-z0-9-]+$/,
];
const DENY: RegExp[] = [/[;&|`$><]/, /kube-system/, /--all\b/, /delete (deployment|namespace|pod|pvc|secret)/, /--replicas=0\b/, /\bexec\b/];

export function checkPolicy(cmd: string): { ok: boolean; reason: string } {
  const c = cmd.trim().replace(/\s+/g, " ");
  const deny = DENY.find((r) => r.test(c));
  if (deny) return { ok: false, reason: `Blocked by policy: matches deny rule ${deny}` };
  if (!ALLOWED.some((r) => r.test(c))) return { ok: false, reason: "Blocked by policy: command is not on the remediation allowlist." };
  return { ok: true, reason: "On the allowlist." };
}

// ---- approval tokens (so apply can't be called without a human approve step)

// Serverless hosts (Vercel) run each request on whichever instance is free, so the
// secret must be the same on every instance. KAVAL_SECRET is preferred; otherwise we
// derive one from the deployment's own server-side settings. Live mode (a real cluster)
// refuses to run without KAVAL_SECRET, because the derived one could be worked out.
const SECRET =
  process.env.KAVAL_SECRET ||
  createHash("sha256")
    .update(`kaval|${process.env.GEMINI_API_KEY ?? ""}|${process.env.VERCEL_PROJECT_ID ?? ""}`)
    .digest("hex");

export function isLiveMode(): boolean {
  return process.env.KAVAL_LIVE === "true";
}

/** Why live mode cannot run, or null when it can. */
export function liveModeProblem(): string | null {
  if (!isLiveMode()) return null;
  if (!process.env.KAVAL_SECRET || process.env.KAVAL_SECRET.length < 32) return "Live mode needs KAVAL_SECRET (32+ characters). Kaval will not change the cluster without it.";
  return null;
}

export function sign(text: string): string {
  return createHmac("sha256", SECRET).update(text).digest("hex");
}

/** Signs the action Kaval proposed, so any server instance can check it later. */
export function proposalSig(investigationId: string, a: Pick<ProposedAction, "id" | "apply_command">): string {
  return sign(`proposal|${investigationId}|${a.id}|${a.apply_command}`).slice(0, 32);
}

/** True when this exact action is the one Kaval proposed for this investigation. */
export function isProposed(investigationId: string, a: ProposedAction | undefined): boolean {
  return !!a?.sig && proposalSig(investigationId, a) === a.sig;
}

export const APPROVAL_TTL_MS = 10 * 60 * 1000;

const g = globalThis as unknown as { __kavalUsedApprovals?: Map<string, number> };
const used = (g.__kavalUsedApprovals ??= new Map<string, number>());

/** An approval is valid for 10 minutes and can be used once. Format: "<expiry ms>.<signature>". */
export function approvalToken(investigationId: string, actionId: string, command: string, now = Date.now()): string {
  const exp = now + APPROVAL_TTL_MS;
  return `${exp}.${sign(`${investigationId}|${actionId}|${command}|${exp}`).slice(0, 32)}`;
}

export type ApprovalCheck = "ok" | "missing" | "invalid" | "expired" | "used";

export function checkApproval(investigationId: string, actionId: string, command: string, token: string | undefined, opts: { consume?: boolean; now?: number } = {}): ApprovalCheck {
  if (!token) return "missing";
  const now = opts.now ?? Date.now();
  const [expRaw, sig] = token.split(".");
  const exp = Number(expRaw);
  if (!sig || !Number.isFinite(exp) || sign(`${investigationId}|${actionId}|${command}|${exp}`).slice(0, 32) !== sig) return "invalid";
  if (exp < now) return "expired";
  for (const [k, e] of used) if (e < now) used.delete(k);
  if (used.has(token)) return "used";
  if (opts.consume !== false) used.set(token, exp);
  return "ok";
}

/** True only for a valid, unexpired approval that has not been used; using it here spends it. */
export function verifyApproval(investigationId: string, actionId: string, command: string, token: string | undefined): boolean {
  return checkApproval(investigationId, actionId, command, token) === "ok";
}
