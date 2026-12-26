// Investigation history and the audit log.
//
// Durable store: Upstash Redis over its REST API, when KV_REST_API_URL + KV_REST_API_TOKEN
// (Vercel Marketplace names) or UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN are set.
// Without them: JSON lines under .kaval/ locally, or per-instance /tmp on Vercel, which is
// temporary. The browser also keeps its own copy of audit entries, so the demo never shows
// an empty log either way.

import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AuditEntry, Verdict } from "./types";

const dataDir = () => process.env.KAVAL_DATA_DIR || (process.env.VERCEL ? "/tmp/kaval" : join(process.cwd(), ".kaval"));
const AUDIT_KEY = "kaval:audit";
const HISTORY_KEY = "kaval:history";
const KEEP = 2000;

type HistoryRow = { id: string; scenario?: string; top: Verdict["top"]; confidence: number; mode: string; at: string };

// ---- Redis (REST), optional

function redisConfig(): { url: string; token: string } | null {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url: url.replace(/\/$/, ""), token } : null;
}

export function storeKind(): "database" | "temporary" {
  return redisConfig() ? "database" : "temporary";
}

async function redis(commands: (string | number)[][]): Promise<unknown[]> {
  const cfg = redisConfig();
  if (!cfg) throw new Error("no redis");
  const r = await fetch(`${cfg.url}/pipeline`, {
    method: "POST",
    headers: { authorization: `Bearer ${cfg.token}`, "content-type": "application/json" },
    body: JSON.stringify(commands),
    cache: "no-store",
    signal: AbortSignal.timeout(4000),
  });
  if (!r.ok) throw new Error(`redis ${r.status}`);
  const out = (await r.json()) as { result?: unknown; error?: string }[];
  const err = out.find((x) => x.error);
  if (err) throw new Error(err.error);
  return out.map((x) => x.result);
}

async function pushJson(key: string, value: unknown): Promise<boolean> {
  if (!redisConfig()) return false;
  try {
    await redis([
      ["LPUSH", key, JSON.stringify(value)],
      ["LTRIM", key, 0, KEEP - 1],
    ]);
    return true;
  } catch {
    return false;
  }
}

async function rangeJson<T>(key: string, limit: number): Promise<T[] | null> {
  if (!redisConfig()) return null;
  try {
    const [rows] = await redis([["LRANGE", key, 0, limit - 1]]);
    return (rows as string[]).map((s) => JSON.parse(s) as T); // newest first
  } catch {
    return null;
  }
}

// ---- local files (fallback)

function ensure() {
  if (!existsSync(dataDir())) mkdirSync(dataDir(), { recursive: true });
}
function appendLine(file: string, value: unknown): boolean {
  try {
    ensure();
    appendFileSync(join(dataDir(), file), JSON.stringify(value) + "\n");
    return true;
  } catch {
    return false;
  }
}
function readLines<T>(file: string, limit: number): T[] {
  try {
    const p = join(dataDir(), file);
    if (!existsSync(p)) return [];
    return readFileSync(p, "utf8")
      .trim()
      .split("\n")
      .filter(Boolean)
      .slice(-limit)
      .map((l) => JSON.parse(l) as T)
      .reverse();
  } catch {
    return [];
  }
}

// ---- public API

const g = globalThis as unknown as { __kavalInv?: Map<string, Verdict>; __kavalAudit?: AuditEntry[] };
const investigations = (g.__kavalInv ??= new Map<string, Verdict>());
const memAudit = (g.__kavalAudit ??= []);

export async function saveInvestigation(v: Verdict): Promise<void> {
  investigations.set(v.investigation_id, v);
  // Keep the full verdict and evidence, not just a summary, so a restart loses nothing.
  if (process.env.KAVAL_LIVE === "true" || redisConfig()) await saveDoc(`inv:${v.investigation_id}`, v);
  const row: HistoryRow = { id: v.investigation_id, scenario: v.scenario_id, top: v.top, confidence: v.confidence, mode: v.mode, at: v.created_at };
  if (!(await pushJson(HISTORY_KEY, row))) appendLine("history.jsonl", row);
}

export function getInvestigation(id: string): Verdict | undefined {
  return investigations.get(id);
}

/** Memory first, then the durable copy. */
export async function loadInvestigation(id: string): Promise<Verdict | undefined> {
  const v = investigations.get(id) ?? (await loadDoc<Verdict>(`inv:${id}`)) ?? undefined;
  if (v) investigations.set(id, v);
  return v;
}

// ---- whole documents (live incidents, change history, full verdicts)

const safeName = (name: string) => name.replace(/[^a-zA-Z0-9_.-]/g, "_");

/** Saves one JSON document under `name`. Redis if configured, else a file written atomically. */
export async function saveDoc(name: string, value: unknown): Promise<boolean> {
  const json = JSON.stringify(value);
  if (redisConfig()) {
    try {
      await redis([["SET", `kaval:doc:${name}`, json]]);
      return true;
    } catch {
      /* fall through to the file */
    }
  }
  try {
    ensure();
    const file = join(dataDir(), `${safeName(name)}.json`);
    writeFileSync(`${file}.tmp`, json);
    renameSync(`${file}.tmp`, file);
    return true;
  } catch {
    return false;
  }
}

export async function loadDoc<T>(name: string): Promise<T | null> {
  if (redisConfig()) {
    try {
      const [raw] = await redis([["GET", `kaval:doc:${name}`]]);
      if (typeof raw === "string") return JSON.parse(raw) as T;
    } catch {
      /* fall through */
    }
  }
  try {
    const file = join(dataDir(), `${safeName(name)}.json`);
    return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as T) : null;
  } catch {
    return null;
  }
}

export async function appendAudit(e: Omit<AuditEntry, "ts">): Promise<AuditEntry> {
  const entry: AuditEntry = { ts: new Date().toISOString(), ...e };
  if (!(await pushJson(AUDIT_KEY, entry)) && !appendLine("audit.jsonl", entry)) memAudit.push(entry);
  return entry;
}

export async function readAudit(limit = 200): Promise<AuditEntry[]> {
  const remote = await rangeJson<AuditEntry>(AUDIT_KEY, limit);
  if (remote) return remote;
  const local = readLines<AuditEntry>("audit.jsonl", limit);
  return local.length ? local : memAudit.slice(-limit).reverse();
}

export async function readHistory(limit = 50): Promise<HistoryRow[]> {
  return (await rangeJson<HistoryRow>(HISTORY_KEY, limit)) ?? readLines<HistoryRow>("history.jsonl", limit);
}

/** Past investigations with the engineer's last word on each, newest first. */
export async function pastIncidents(limit = 200): Promise<Verdict["similar"]> {
  const [hist, allAudit] = await Promise.all([readHistory(limit), readAudit(1000)]);
  const audit = allAudit.filter((a) => a.kind === "diagnosis");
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
