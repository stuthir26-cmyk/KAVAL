// Deterministic matcher that maps an incoming Alertmanager JSON payload or
// plain-text alert page to the closest telemetry scenario using only observable
// alert/title/symptom signals (never ground-truth labels).

import { redact } from "./redact";
import type { Scenario } from "./types";

export interface AlertMatch {
  scenario: Scenario;
  score: number;
  reason: string;
  alert_summary: string;
}

interface ParsedAlert {
  summary: string;
  services: string[];
  alertNames: string[];
  tokens: string[];
}

const STOPWORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "that",
  "this",
  "firing",
  "alert",
  "critical",
  "warning",
  "service",
  "pod",
  "default",
  "namespace",
  "error",
  "high",
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9-]+/)
    .filter((w) => w.length >= 3 && !STOPWORDS.has(w));
}

export function parseAlertInput(raw: string): ParsedAlert {
  const clean = redact(raw).trim();
  const services = new Set<string>();
  const alertNames = new Set<string>();
  const textParts: string[] = [];

  try {
    const parsed = JSON.parse(clean) as unknown;
    const list = Array.isArray(parsed)
      ? parsed
      : typeof parsed === "object" && parsed !== null && Array.isArray((parsed as { alerts?: unknown[] }).alerts)
        ? (parsed as { alerts: unknown[] }).alerts
        : typeof parsed === "object" && parsed !== null
          ? [parsed]
          : [];

    for (const item of list) {
      if (typeof item !== "object" || item === null) continue;
      const obj = item as {
        labels?: Record<string, unknown>;
        annotations?: Record<string, unknown>;
        alertname?: unknown;
        service?: unknown;
        summary?: unknown;
      };
      const labels = obj.labels ?? {};
      const ann = obj.annotations ?? {};
      const svc = labels.service ?? labels.app ?? labels.container ?? obj.service;
      if (typeof svc === "string" && svc.trim()) services.add(svc.trim().toLowerCase());
      const name = labels.alertname ?? obj.alertname;
      if (typeof name === "string" && name.trim()) alertNames.add(name.trim().toLowerCase());
      for (const v of [name, svc, ann.summary, ann.description, obj.summary]) {
        if (typeof v === "string" && v.trim()) textParts.push(v.trim());
      }
    }
  } catch {
    /* plain text alert */
  }

  const summary = (textParts.length ? textParts.join(" · ") : clean).slice(0, 400);
  const tokens = [...new Set([...tokenize(summary), ...services, ...alertNames])];
  return {
    summary,
    services: [...services],
    alertNames: [...alertNames],
    tokens,
  };
}

export function matchAlertToScenario(raw: string, scenarios: Scenario[]): AlertMatch | null {
  if (!raw.trim() || !scenarios.length) return null;
  const parsed = parseAlertInput(raw);
  const lower = raw.toLowerCase();

  // Direct ID mention (e.g., "S04", "D2", "R01")
  const direct = scenarios.find((s) => new RegExp(`\\b${s.id.toLowerCase()}\\b`).test(lower));
  if (direct) {
    return {
      scenario: direct,
      score: 100,
      reason: `Matched scenario ID ${direct.id}`,
      alert_summary: parsed.summary,
    };
  }

  let best: AlertMatch | null = null;
  for (const s of scenarios) {
    let score = 0;
    const hits: string[] = [];

    const firingServices = new Set(s.telemetry.alerts.map((a) => a.service.toLowerCase()));
    const alertNames = new Set(s.telemetry.alerts.map((a) => a.name.toLowerCase()));
    const titleLower = s.title.toLowerCase();

    for (const svc of parsed.services) {
      if (firingServices.has(svc)) {
        score += 10;
        hits.push(`alerting service ${svc}`);
      } else if (s.telemetry.services.some((x) => x.toLowerCase() === svc)) {
        score += 5;
        hits.push(`service ${svc}`);
      }
    }

    for (const an of parsed.alertNames) {
      if (alertNames.has(an)) {
        score += 8;
        hits.push(`alert ${an}`);
      }
    }

    for (const tok of parsed.tokens) {
      if (firingServices.has(tok)) {
        score += 7;
        hits.push(tok);
      } else if (s.telemetry.services.some((x) => x.toLowerCase() === tok)) {
        score += 4;
        hits.push(tok);
      }
      if (titleLower.includes(tok)) {
        score += 5;
        hits.push(`"${tok}"`);
      }
      if ([...alertNames].some((a) => a.includes(tok))) {
        score += 4;
      }
    }

    if (score > 0 && (!best || score > best.score)) {
      best = {
        scenario: s,
        score,
        reason: hits.length
          ? `Matched ${s.id} via ${[...new Set(hits)].slice(0, 3).join(", ")}`
          : `Closest symptom match (${s.id})`,
        alert_summary: parsed.summary,
      };
    }
  }

  return best && best.score >= 4 ? best : null;
}
