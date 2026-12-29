// Which recorded change may Kaval offer to reverse? The latest one is not always the cause:
// it may be a correction, already replaced, or too old to explain this fault. Reversing one
// of those could bring an old fault back, so when none qualifies Kaval offers no reversal.

import type { ChangeRecord } from "./types";

/** A change must come at most this long before the first abnormal signal. */
const MAX_LEAD_MS = 10 * 60 * 1000;
/** The watcher polls and metrics arrive in steps, so a cause can be recorded slightly late. */
const LATE_MS = 30 * 1000;

/** The setting a change touches, and its values before and after. Null when it has no old value. */
function settingOf(c: ChangeRecord): { key: string; from: string; to: string } | null {
  if (c.kind === "chaos") return null;
  if (c.from_replicas !== undefined && c.to_replicas !== undefined) return { key: "replicas", from: String(c.from_replicas), to: String(c.to_replicas) };
  if (c.previous === undefined) return null;
  const to = c.detail.replace(/^env\s+/, "");
  const key = to.match(/^(image(?: [\w.-]+:(?= ))?|[\w.]+)/)?.[1] ?? c.kind;
  return { key, from: c.previous.replace(/^env\s+/, ""), to };
}

/**
 * Marks changes that must not be reversed: those replaced since, and those that put a setting
 * back to an earlier value. Needs the full list, Kaval's own fixes included. Returns copies.
 */
export function markSettled(changes: ChangeRecord[]): ChangeRecord[] {
  const out = changes.map((c) => ({ ...c })).sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
  // Per setting, the values that led to the current one. Going back to one of them is a
  // correction and forgets what came after, so breaking the same setting again still counts.
  const paths = new Map<string, string[]>();
  const last = new Map<string, ChangeRecord>();
  for (const c of out) {
    const s = settingOf(c);
    if (!s) continue;
    const id = `${c.service}/${s.key}`;
    // History that starts with Kaval's own fix starts with the good value; the old one was the fault.
    const path = paths.get(id) ?? (c.by_kaval ? [] : [s.from]);
    const before = last.get(id);
    if (before) before.settled ??= "replaced";
    // The list can have gaps: Kaval's own fixes are left out of the evidence, and the watcher may
    // have been off. The old value says where the setting really was just before this change.
    if (path.length && path[path.length - 1] !== s.from) {
      const was = path.indexOf(s.from);
      if (was >= 0) path.length = was + 1;
      else path.push(s.from);
    }
    const at = path.indexOf(s.to);
    if (at >= 0) {
      c.settled ??= "correction";
      path.length = at + 1;
    } else {
      path.push(s.to);
    }
    paths.set(id, path);
    last.set(id, c);
  }
  // A rollback restores the whole revision, so it is only safe if it undoes nothing else:
  // no later revision, and no correction made in the same rollout.
  const rolled = out.filter((c) => c.to_revision !== undefined);
  for (const c of rolled) {
    const same = rolled.filter((x) => x.service === c.service);
    const later = same.some((x) => Date.parse(x.ts) > Date.parse(c.ts) && x.to_revision !== c.to_revision);
    const mixed = same.some((x) => x.to_revision === c.to_revision && x.settled === "correction");
    if (later) c.settled ??= "replaced";
    else if (mixed) c.settled ??= "correction";
  }
  return out;
}

/**
 * The latest change to this service that is still active, not a correction, and well timed.
 * `marked` changes were already checked against the full history. Checking the shortened list
 * again would mistake a bad release that came back after Kaval's own fix for a correction.
 */
export function reversibleChange(changes: ChangeRecord[], service: string, onsetMs: number, marked = false): ChangeRecord | undefined {
  return (marked ? [...changes].sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts)) : markSettled(changes))
    .reverse()
    .find((c) => {
      const t = Date.parse(c.ts);
      return c.service === service && !c.settled && t <= onsetMs + LATE_MS && t >= onsetMs - MAX_LEAD_MS;
    });
}
