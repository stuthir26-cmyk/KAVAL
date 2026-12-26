// Named baselines, run on the same telemetry as Kaval.
// B1 "raw-log prompt": paste the logs and alerts into Gemini and ask for the cause.
//    Limitation: no call graph or onset order, no citations, context grows with log volume,
//    and it tends to blame the loudest service.
// B2 "most alerts": the service with the most alert firings is the cause.
//    Limitation: fails on cascades, where callers of the broken service alert more.
// B3 "latest change wins": the service with the newest change before the first alert.
//    A one-line rule a judge might suggest. Limitation: any harmless later change
//    (the finale's email decoy) takes the blame.

import type { Telemetry } from "./types";
import { generateJson, newUsage, costUsd, type Usage } from "./gemini";
import { redact } from "./redact";

export interface BaselineResult {
  name: "B1" | "B2" | "B3";
  ranked: string[];
  ok: boolean;
  error?: string;
  prompt_tokens: number;
  output_tokens: number;
  est_cost_usd: number;
  elapsed_ms: number;
  truncated?: boolean;
}

export function baselineMostAlerts(t: Telemetry): BaselineResult {
  const start = Date.now();
  const c: Record<string, number> = {};
  for (const a of t.alerts) c[a.service] = (c[a.service] ?? 0) + 1;
  const ranked = Object.entries(c)
    .sort((a, b) => b[1] - a[1])
    .map(([s]) => s);
  return { name: "B2", ranked, ok: true, prompt_tokens: 0, output_tokens: 0, est_cost_usd: 0, elapsed_ms: Date.now() - start };
}

export function baselineLatestChange(t: Telemetry): BaselineResult {
  const start = Date.now();
  const firstAlert = t.alerts.map((a) => Date.parse(a.ts)).sort((a, b) => a - b)[0] ?? Infinity;
  const ranked = [...new Set(
    t.changes
      .filter((c) => !c.by_kaval && Date.parse(c.ts) <= firstAlert)
      .sort((a, b) => b.ts.localeCompare(a.ts))
      .map((c) => c.service),
  )];
  return { name: "B3", ranked, ok: true, prompt_tokens: 0, output_tokens: 0, est_cost_usd: 0, elapsed_ms: Date.now() - start };
}

const MAX_CHARS = Number(process.env.B1_MAX_CHARS ?? 60000); // keep inside free-tier request limits

/** The exact B1 prompt: alerts + every log line, cut to the newest MAX_CHARS if too long. */
export function b1Prompt(t: Telemetry): { prompt: string; truncated: boolean; full_chars: number } {
  const body =
    "ALERTS:\n" +
    t.alerts.map((a) => `${a.ts} ${a.severity} ${a.name} ${a.service}`).join("\n") +
    "\n\nLOGS:\n" +
    t.logs.map((l) => `${l.ts} ${l.service} ${l.level} ${redact(l.msg)}`).join("\n");
  const truncated = body.length > MAX_CHARS;
  const prompt = `${truncated ? body.slice(-MAX_CHARS) : body}\n\nWhich service is the root cause of this incident? Rank the 3 most likely services.`;
  return { prompt, truncated, full_chars: body.length };
}

export async function baselineRawLogPrompt(t: Telemetry): Promise<BaselineResult> {
  const start = Date.now();
  const usage: Usage = newUsage();
  const { prompt, truncated } = b1Prompt(t);
  try {
    const res = await generateJson<{ ranked: string[] }>({
      system: "You are an SRE assistant.",
      prompt,
      schema: {
        type: "object",
        properties: { ranked: { type: "array", items: { type: "string", enum: [...t.services] }, minItems: 1, maxItems: 3 } },
        required: ["ranked"],
      },
      usage,
    });
    return { name: "B1", ranked: res.ranked, ok: true, truncated, prompt_tokens: usage.prompt_tokens, output_tokens: usage.output_tokens, est_cost_usd: costUsd(usage), elapsed_ms: Date.now() - start };
  } catch (e) {
    return { name: "B1", ranked: [], ok: false, error: (e as Error).message, truncated, prompt_tokens: usage.prompt_tokens, output_tokens: usage.output_tokens, est_cost_usd: costUsd(usage), elapsed_ms: Date.now() - start };
  }
}
