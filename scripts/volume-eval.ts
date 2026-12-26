/*
 * Log-volume test: what happens to "paste the logs into an LLM" (baseline B1) and to Kaval
 * as the log volume of the same incident grows (1x, 5x, 20x, 50x the fixture's lines).
 *
 * Extra lines are ordinary INFO traffic from every service, spread evenly over the window,
 * like a real busy cluster. Nothing about the fault changes.
 *
 *   npm run eval:volume                 # deterministic: prompt sizes, what B1 can still see
 *   npm run eval:volume -- --gemini     # also asks Gemini for B1 and Kaval answers (uses quota)
 *
 * Writes eval/volume.md, eval/volume.json and eval/volume.svg.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SCENARIOS } from "../src/fixtures";
import { investigate } from "../src/lib/investigate";
import { b1Prompt, baselineRawLogPrompt } from "../src/lib/baselines";
import { geminiConfigured, getDefaultModel } from "../src/lib/gemini";
import type { LogLine, Telemetry } from "../src/lib/types";

for (const f of [".env.local", ".env"]) {
  const p = join(process.cwd(), f);
  if (!existsSync(p)) continue;
  for (const line of readFileSync(p, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
  }
}

const args = process.argv.slice(2);
const useGemini = args.includes("--gemini") && geminiConfigured();
const MULTIPLIERS = [1, 5, 20, 50];
const tokens = (chars: number) => Math.round(chars / 4); // usual rough rule for English + logs
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const PATHS = ["/", "/product/OLJCESPC7Z", "/cart", "/product/66VCHSJNUP", "/setCurrency", "/product/1YMWWN1N4O"];

/** Adds (k-1)x ordinary INFO lines, spread over the window, then re-sorts by time. */
function inflate(base: Telemetry, k: number): Telemetry {
  const t = structuredClone(base);
  const extra = base.logs.length * (k - 1);
  const startMs = Date.parse(t.start);
  const spanMs = (t.points - 1) * t.step_s * 1000;
  const added: LogLine[] = [];
  for (let i = 0; i < extra; i++) {
    const service = t.services[i % t.services.length];
    const ts = new Date(startMs + Math.floor(((i * 7919) % extra) / Math.max(1, extra) * spanMs)).toISOString();
    const path = PATHS[i % PATHS.length];
    added.push({ ts, service, level: "INFO", msg: `request served method=GET path=${path} status=200 duration_ms=${8 + (i % 23)}` });
  }
  t.logs = [...t.logs, ...added].sort((a, b) => a.ts.localeCompare(b.ts));
  return t;
}

interface Row {
  scenario: string;
  truth: string;
  k: number;
  log_lines: number;
  b1_full_tokens: number;
  b1_sent_tokens: number;
  b1_truncated: boolean;
  /** Did the broken service's first WARN/ERROR line survive the cut? null = it logs none. */
  b1_sees_first_error: boolean | null;
  b1_answer?: string | null;
  kaval_ledger_items: number;
  kaval_tokens: number;
  kaval_answer: string | null;
}

(async () => {
  const rows: Row[] = [];
  console.log(`Volume eval on ${SCENARIOS.length} scenarios x ${MULTIPLIERS.join("/")}x logs. ${useGemini ? `Gemini ${getDefaultModel()}` : "Deterministic (no Gemini)"}.`);
  for (const s of SCENARIOS) {
    for (const k of MULTIPLIERS) {
      const t = inflate(s.telemetry, k);
      const b1 = b1Prompt(t);
      const firstErr = t.logs.find((l) => l.service === s.truth.service && l.level !== "INFO");
      const sees = firstErr ? b1.prompt.includes(`${firstErr.ts} ${firstErr.service} ${firstErr.level}`) : null;
      const v = await investigate(structuredClone(t), { scenarioId: s.id, useGemini, agent: useGemini });
      const row: Row = {
        scenario: s.id,
        truth: s.truth.service,
        k,
        log_lines: t.logs.length,
        b1_full_tokens: tokens(b1.full_chars),
        b1_sent_tokens: tokens(b1.prompt.length),
        b1_truncated: b1.truncated,
        b1_sees_first_error: sees,
        kaval_ledger_items: v.evidence.length,
        kaval_tokens: useGemini ? v.stats.prompt_tokens + v.stats.output_tokens : tokens(JSON.stringify(v.evidence).length),
        kaval_answer: v.top?.service ?? null,
      };
      if (useGemini) {
        const r = await baselineRawLogPrompt(t);
        row.b1_answer = r.ok ? (r.ranked[0] ?? null) : null;
        await sleep(Number(process.env.EVAL_DELAY_MS ?? 6000));
      }
      rows.push(row);
    }
    process.stdout.write(".");
  }
  console.log("");

  const by = (k: number) => rows.filter((r) => r.k === k);
  const avg = (xs: number[]) => Math.round(xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length));
  const summary = MULTIPLIERS.map((k) => {
    const rs = by(k);
    const withErr = rs.filter((r) => r.b1_sees_first_error !== null);
    return {
      k,
      log_lines: avg(rs.map((r) => r.log_lines)),
      b1_full_tokens: avg(rs.map((r) => r.b1_full_tokens)),
      b1_sent_tokens: avg(rs.map((r) => r.b1_sent_tokens)),
      b1_truncated: rs.filter((r) => r.b1_truncated).length,
      b1_sees_first_error: withErr.filter((r) => r.b1_sees_first_error).length,
      b1_error_cases: withErr.length,
      b1_top1: useGemini ? rs.filter((r) => r.b1_answer === r.truth).length : null,
      kaval_tokens: avg(rs.map((r) => r.kaval_tokens)),
      kaval_ledger_items: avg(rs.map((r) => r.kaval_ledger_items)),
      kaval_top1: rs.filter((r) => r.kaval_answer === r.truth).length,
      n: rs.length,
    };
  });

  const out = join(process.cwd(), "eval");
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "volume.json"), JSON.stringify({ generated: new Date().toISOString(), gemini: useGemini ? getDefaultModel() : null, summary, rows }, null, 2));
  writeFileSync(join(out, "volume.svg"), chart(summary));

  const md = [
    `# Log volume: raw-log prompting (B1) vs Kaval`,
    ``,
    `Generated ${new Date().toISOString()}. ${SCENARIOS.length} scenarios, each with its logs multiplied by ${MULTIPLIERS.join(", ")}x using ordinary INFO traffic from every service. ${useGemini ? `Answers from Gemini ${getDefaultModel()}.` : "Deterministic run: sizes and visibility only, no Gemini answers (add `--gemini` for those)."}`,
    ``,
    `![Tokens and visibility as log volume grows](volume.svg)`,
    ``,
    `| Logs | Avg log lines | B1 prompt if sent whole (tokens) | B1 actually sent (tokens) | B1 cut to fit | B1 still sees the first error of the broken service | ${useGemini ? "B1 top-1 | " : ""}Kaval evidence items | Kaval tokens | Kaval top-1${useGemini ? "" : " (rule-based)"} |`,
    `|---|---:|---:|---:|---:|---:|${useGemini ? "---:|" : ""}---:|---:|---:|`,
    ...summary.map(
      (r) =>
        `| ${r.k}x | ${r.log_lines.toLocaleString("en-US")} | ${r.b1_full_tokens.toLocaleString("en-US")} | ${r.b1_sent_tokens.toLocaleString("en-US")} | ${r.b1_truncated}/${r.n} | ${r.b1_sees_first_error}/${r.b1_error_cases} | ${useGemini ? `${r.b1_top1}/${r.n} | ` : ""}${r.kaval_ledger_items} | ${r.kaval_tokens.toLocaleString("en-US")} | ${r.kaval_top1}/${r.n} |`,
    ),
    ``,
    `## How to read this`,
    `- **B1** pastes alerts and every log line into one prompt. Past ${"`B1_MAX_CHARS`"} (60,000 characters, to stay inside free-tier request limits) it keeps only the newest lines, so the first errors, which show where the fault started, are the first thing it loses.`,
    `- "Still sees the first error" counts scenarios whose broken service logs at least one WARN or ERROR line; latency faults often log none.`,
    `- **Kaval** sends Gemini its evidence ledger, not the logs. The ledger is built from the who-broke-first ranking, so its size stays flat as volume grows.`,
    `- ${useGemini ? "Kaval tokens are Gemini's reported prompt + output tokens." : "Token figures here are estimates (characters / 4) of the telemetry each one sends. With Gemini, Kaval's full call including instructions measured about 6.5k tokens at 1x (eval/gemini/)."}`,
    `- Logs are synthetic, so treat these as the shape of the trend, not production numbers.`,
  ].join("\n");
  writeFileSync(join(out, "volume.md"), md + "\n");
  console.table(summary);
  console.log("Wrote eval/volume.md, eval/volume.json, eval/volume.svg");
})();

type Summary = { k: number; log_lines: number; b1_full_tokens: number; kaval_tokens: number; b1_sees_first_error: number; b1_error_cases: number };

/** Two small static charts (one measure each): tokens, and % of incidents where B1 still sees the first error. */
function chart(sum: Summary[]): string {
  const W = 1000, H = 400, pad = { l: 64, t: 56, b: 64 };
  const LABEL_W = 140, YAXIS_W = 56;
  const pw = (W - pad.l - 2 * LABEL_W - YAXIS_W) / 2, ph = H - pad.t - pad.b;
  const BG = "#151719", INK = "#e9e4d8", MUTED = "#a9a497", GRID = "#33383d", KAVAL = "#C98A2A", B1 = "#4F8FD6";
  const font = `font-family="IBM Plex Sans, system-ui, sans-serif"`;
  const xs = sum.map((_, i) => i); // evenly spaced steps: 1x, 5x, 20x, 50x
  const x = (i: number, x0: number) => x0 + 12 + (i / Math.max(1, xs.length - 1)) * (pw - 24);

  const panel = (x0: number, title: string, yMax: number, yTicks: number[], fmt: (v: number) => string, series: { name: string; color: string; vals: number[] }[]) => {
    const y = (v: number) => pad.t + ph - (v / yMax) * ph;
    let g = `<text x="${x0}" y="${pad.t - 24}" fill="${INK}" font-size="16" font-weight="600" ${font}>${title}</text>`;
    for (const t of yTicks) {
      g += `<line x1="${x0}" x2="${x0 + pw}" y1="${y(t)}" y2="${y(t)}" stroke="${GRID}" stroke-width="1"/>`;
      g += `<text x="${x0 - 8}" y="${y(t) + 4}" fill="${MUTED}" font-size="12" text-anchor="end" ${font}>${fmt(t)}</text>`;
    }
    for (const i of xs) {
      g += `<text x="${x(i, x0)}" y="${pad.t + ph + 20}" fill="${INK}" font-size="12" text-anchor="middle" ${font}>${sum[i].k}x</text>`;
      g += `<text x="${x(i, x0)}" y="${pad.t + ph + 36}" fill="${MUTED}" font-size="11" text-anchor="middle" ${font}>${sum[i].log_lines.toLocaleString("en-US")} lines</text>`;
    }
    for (const s of series) {
      const pts = s.vals.map((v, i) => `${x(xs[i], x0).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
      g += `<polyline points="${pts}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
      s.vals.forEach((v, i) => (g += `<circle cx="${x(xs[i], x0).toFixed(1)}" cy="${y(v).toFixed(1)}" r="4" fill="${s.color}" stroke="${BG}" stroke-width="2"/>`));
      const last = s.vals[s.vals.length - 1];
      g += `<text x="${x0 + pw + 10}" y="${y(last) + 4}" fill="${INK}" font-size="13" font-weight="600" ${font}>${s.name} <tspan fill="${MUTED}" font-weight="400">${fmt(last)}</tspan></text>`;
    }
    return g;
  };
  const niceMax = (v: number) => {
    const p = 10 ** Math.floor(Math.log10(v));
    return Math.ceil(v / p) * p;
  };
  const tMax = niceMax(Math.max(...sum.map((s) => s.b1_full_tokens)));
  const left = panel(pad.l, "Tokens of telemetry sent to the model", tMax, [0, tMax / 2, tMax], (v) => (v >= 10000 ? `${Math.round(v / 1000)}k` : v >= 1000 ? `${(v / 1000).toFixed(1)}k` : `${v}`), [
    { name: "B1 raw logs", color: B1, vals: sum.map((s) => s.b1_full_tokens) },
    { name: "Kaval", color: KAVAL, vals: sum.map((s) => s.kaval_tokens) },
  ]);
  const right = panel(pad.l + pw + LABEL_W + YAXIS_W, "B1 still sees the first error (%)", 100, [0, 50, 100], (v) => `${Math.round(v)}%`, [
    { name: "B1 raw logs", color: B1, vals: sum.map((s) => (100 * s.b1_sees_first_error) / Math.max(1, s.b1_error_cases)) },
  ]);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="As log volume grows, raw-log prompting needs far more tokens and loses sight of where the fault started, while Kaval's input stays flat.">
<rect width="${W}" height="${H}" fill="${BG}"/>
${left}
${right}
<text x="${pad.l}" y="${H - 6}" fill="${MUTED}" font-size="11" ${font}>Synthetic fixtures with extra INFO traffic. Token figures are estimates (characters / 4). Source: scripts/volume-eval.ts</text>
</svg>
`;
}
