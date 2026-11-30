// Investigation history and the audit log.
// Locally: JSON lines under .kaval/ (gitignored). On Vercel: /tmp, which is per-instance
// and temporary. That is fine for a demo; a real deployment would use a database.

import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { AuditEntry, Verdict } from "./types";

const DIR = process.env.KAVAL_DATA_DIR || (process.env.VERCEL ? "/tmp/kaval" : join(process.cwd(), ".kaval"));

function ensure() {
  if (!existsSync(DIR)) mkdirSync(DIR, { recursive: true });
}

const g = globalThis as unknown as { __kavalInv?: Map<string, Verdict> };
const investigations = (g.__kavalInv ??= new Map<string, Verdict>());

export function saveInvestigation(v: Verdict) {
  investigations.set(v.investigation_id, v);
  try {
    ensure();
    appendFileSync(join(DIR, "history.jsonl"), JSON.stringify({ id: v.investigation_id, scenario: v.scenario_id, top: v.top, confidence: v.confidence, mode: v.mode, at: v.created_at }) + "\n");
  } catch {
    /* read-only filesystem: keep in memory only */
  }
}

export function getInvestigation(id: string): Verdict | undefined {
  return investigations.get(id);
}

export function appendAudit(e: Omit<AuditEntry, "ts">): AuditEntry {
  const entry: AuditEntry = { ts: new Date().toISOString(), ...e };
  try {
    ensure();
    appendFileSync(join(DIR, "audit.jsonl"), JSON.stringify(entry) + "\n");
  } catch {
    memAudit.push(entry);
  }
  return entry;
}
const memAudit: AuditEntry[] = [];

export function readAudit(limit = 200): AuditEntry[] {
  try {
    const p = join(DIR, "audit.jsonl");
    if (!existsSync(p)) return memAudit.slice(-limit).reverse();
    const lines = readFileSync(p, "utf8").trim().split("\n").filter(Boolean);
    return lines.slice(-limit).map((l) => JSON.parse(l) as AuditEntry).reverse();
  } catch {
    return memAudit.slice(-limit).reverse();
  }
}

export function readHistory(limit = 50): { id: string; scenario?: string; top: Verdict["top"]; confidence: number; mode: string; at: string }[] {
  try {
    const p = join(DIR, "history.jsonl");
    if (!existsSync(p)) return [];
    return readFileSync(p, "utf8").trim().split("\n").filter(Boolean).slice(-limit).map((l) => JSON.parse(l)).reverse();
  } catch {
    return [];
  }
}

/** Past investigations with the engineer's last word on each, newest first. */
export function pastIncidents(limit = 200): Verdict["similar"] {
  const hist = readHistory(limit);
  const audit = readAudit(1000).filter((a) => a.kind === "diagnosis");
  return hist
    .map((h) => {
      const d = audit.find((x) => x.investigation_id === h.id); // readAudit is newest first
      const service = d?.decision === "correct" && d.service ? d.service : h.top?.service;
      return service
        ? { investigation_id: h.id, scenario_id: h.scenario, service, decision: d?.decision ?? "not reviewed", at: h.at, note: d?.decision === "correct" ? d.detail.slice(0, 160) : undefined }
        : null;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);
}
