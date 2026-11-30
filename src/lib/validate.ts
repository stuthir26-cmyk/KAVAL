// The citation lock. Plain code, no AI: every claim must cite evidence that exists,
// names the services the claim mentions, and covers any time the claim states.

import type { Claim, Evidence } from "./types";

const TIME_RE = /\b(\d{2}):(\d{2})(?::(\d{2}))?\b/g;

function secondsOfDay(ts: string) {
  const d = new Date(ts);
  return d.getUTCHours() * 3600 + d.getUTCMinutes() * 60 + d.getUTCSeconds();
}

export function validateClaim(text: string, ids: string[], ledger: Evidence[], services: string[]): Claim {
  const cited = ids.map((id) => ledger.find((e) => e.id === id));
  if (!ids.length) return { text, evidence_ids: ids, verified: false, problem: "No evidence cited." };
  const unknown = ids.filter((_, i) => !cited[i]);
  if (unknown.length) return { text, evidence_ids: ids, verified: false, problem: `Cites evidence that does not exist: ${unknown.join(", ")}.` };
  const ev = cited as Evidence[];

  // Every service the claim names must appear in at least one cited item.
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const named = services.filter((s) => new RegExp(`(^|[^\\w-])${esc(s)}($|[^\\w-])`).test(text));
  const missing = named.filter((s) => !ev.some((e) => e.service === s || e.text.includes(s)));
  if (missing.length) {
    return { text, evidence_ids: ids, verified: false, problem: `Mentions ${missing.join(", ")} but no cited evidence is about it.` };
  }

  // Any clock time in the claim must fall inside a cited item's window (±60 s).
  const times = [...text.matchAll(TIME_RE)].map((m) => +m[1] * 3600 + +m[2] * 60 + +(m[3] ?? 0));
  for (const tt of times) {
    const ok = ev.some((e) => {
      const a = secondsOfDay(e.ts) - 60;
      const b = secondsOfDay(e.ts_end ?? e.ts) + 60;
      return tt >= a && tt <= b;
    });
    if (!ok) return { text, evidence_ids: ids, verified: false, problem: `States a time that no cited evidence covers.` };
  }
  return { text, evidence_ids: ids, verified: true };
}

export function citationValidity(claims: Claim[]): number {
  if (!claims.length) return 0;
  return +(claims.filter((c) => c.verified).length / claims.length).toFixed(3);
}
