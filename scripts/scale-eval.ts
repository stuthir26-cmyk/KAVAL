/*
 * Scale test: measures raw telemetry items, ledger items (% reduction), token use,
 * cost, latency, and Top-1 accuracy as microservice count grows (11 -> 25 -> 50 -> 80,
 * plus any recorded Set A fixtures present in src/fixtures/index.ts).
 *
 *   npm run eval:scale                # measure with Gemini (or fallback if no key)
 *   npm run eval:scale -- --no-gemini # measure deterministic pipeline & payload size
 *
 * Writes eval/scale.md.
 */
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { SCENARIOS } from "../src/fixtures";
import { investigate } from "../src/lib/investigate";
import { CALLS } from "../src/lib/topology";
import { geminiConfigured, getDefaultModel } from "../src/lib/gemini";
import type { Scenario, Telemetry } from "../src/lib/types";

for (const f of [".env.local", ".env"]) {
  const p = join(process.cwd(), f);
  if (!existsSync(p)) continue;
  for (const line of readFileSync(p, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
  }
}

const args = process.argv.slice(2);
function flagVal(name: string): string | undefined {
  const eq = args.find((a) => a.startsWith(`${name}=`));
  if (eq) return eq.split("=").slice(1).join("=");
  const idx = args.indexOf(name);
  return idx >= 0 ? args[idx + 1] : undefined;
}
const modelFlag = flagVal("--model");
if (modelFlag) process.env.GEMINI_MODEL = modelFlag;

const noGemini = args.includes("--no-gemini") || !geminiConfigured();
const DELAY = Number(process.env.EVAL_DELAY_MS ?? 6000);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function isRecorded(s: Scenario): boolean {
  const src = (s.telemetry.source ?? "").toLowerCase();
  const prov = (s.provenance ?? "").toLowerCase();
  return src.startsWith("recorded") || prov.startsWith("recorded");
}

/** Deterministically scale an 11-service scenario up to `targetServices` healthy neighbors. */
function scaleTelemetry(base: Telemetry, targetServices: number): Telemetry {
  const t = structuredClone(base);
  const graph: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(t.topology && Object.keys(t.topology).length ? t.topology : CALLS)) {
    graph[k] = [...v];
  }
  const startMs = Date.parse(t.start);
  const isoAt = (idx: number) => new Date(startMs + idx * t.step_s * 1000).toISOString().replace(".000Z", "Z");

  let n = t.services.length;
  while (n < targetServices) {
    n++;
    const name = `svc-extra-${String(n).padStart(2, "0")}`;
    t.services.push(name);
    graph[name] = [];
    // Attach extra services as downstream leaves of frontend or prior extra services (not touching redis-cart).
    const parent = n % 3 === 0 ? "frontend" : n > 14 ? `svc-extra-${String(n - 2).padStart(2, "0")}` : "frontend";
    if (!graph[parent]) graph[parent] = [];
    graph[parent].push(name);

    const pts = t.points;
    t.metrics[name] = {
      error_rate: Array.from({ length: pts }, (_, i) => +(0.002 + ((i + n) % 5) * 0.0007).toFixed(4)),
      p95_ms: Array.from({ length: pts }, (_, i) => 12 + ((i * 3 + n) % 6)),
      restarts: Array.from({ length: pts }, () => 0),
      cpu: Array.from({ length: pts }, (_, i) => +(0.16 + ((i + n) % 4) * 0.02).toFixed(2)),
      mem_mb: Array.from({ length: pts }, (_, i) => 64 + ((i + n) % 3)),
    };

    for (let i = 0; i < pts; i += 4) {
      t.logs.push({ ts: isoAt(i), service: name, level: "INFO", msg: `handled health/request batch=${i}` });
    }
    for (let i = 10; i < pts; i += 10) {
      const traceId = `scale${String(n).padStart(2, "0")}${String(i).padStart(4, "0")}`;
      t.spans.push({
        trace_id: traceId,
        span_id: `sp${n}_${i}`,
        service: name,
        op: `grpc.${name}/ping`,
        ts: isoAt(i),
        duration_ms: 10 + (n % 5),
        status: "OK",
      });
    }
    if (n % 5 === 0) {
      t.alerts.push({ ts: isoAt(Math.min(pts - 1, 20)), name: "HighCPU", service: name, severity: "warning" });
    }
  }
  t.topology = graph;
  return t;
}

interface ScaleRow {
  label: string;
  provenance: string;
  services: number;
  raw_items: number;
  ledger_items: number;
  pct_sent: string;
  prompt_tokens: number;
  output_tokens: number;
  total_tokens: number;
  est_cost_usd: number;
  elapsed_ms: number;
  top1_hit: boolean;
  mode: string;
}

(async () => {
  const base = SCENARIOS.find((s) => s.id === "S04") ?? SCENARIOS[0];
  if (!base) {
    console.error("No scenarios found.");
    process.exit(1);
  }

  const targets: { label: string; provenance: string; truth: string; telemetry: Telemetry }[] = [
    { label: `${base.id} (Online Boutique)`, provenance: "Set B (synthetic)", truth: base.truth.service, telemetry: structuredClone(base.telemetry) },
    { label: "Scaled 25 services", provenance: "Synthetic scale extrapolation (from S04)", truth: base.truth.service, telemetry: scaleTelemetry(base.telemetry, 25) },
    { label: "Scaled 50 services", provenance: "Synthetic scale extrapolation (from S04)", truth: base.truth.service, telemetry: scaleTelemetry(base.telemetry, 50) },
    { label: "Scaled 80 services", provenance: "Synthetic scale extrapolation (from S04)", truth: base.truth.service, telemetry: scaleTelemetry(base.telemetry, 80) },
  ];

  // Include any recorded Set A scenario(s) automatically once present.
  const recorded = SCENARIOS.filter(isRecorded);
  const seenCounts = new Set<number>();
  for (const r of recorded) {
    if (seenCounts.has(r.telemetry.services.length)) continue;
    seenCounts.add(r.telemetry.services.length);
    targets.push({
      label: `${r.id} (Recorded cluster)`,
      provenance: r.telemetry.source || "Set A (recorded)",
      truth: r.truth.service,
      telemetry: structuredClone(r.telemetry),
    });
  }

  console.log(`Kaval scale eval: ${targets.length} configurations, ${noGemini ? "NO Gemini (rule-based)" : `Gemini model ${getDefaultModel()}`}`);
  const rows: ScaleRow[] = [];
  for (let i = 0; i < targets.length; i++) {
    const item = targets[i];
    if (i > 0 && !noGemini) await sleep(DELAY);
    const v = await investigate(item.telemetry, { scenarioId: item.label, useGemini: !noGemini });
    const pct = ((v.stats.evidence_items / Math.max(1, v.stats.raw_items)) * 100).toFixed(2) + "%";
    const row: ScaleRow = {
      label: item.label,
      provenance: item.provenance,
      services: item.telemetry.services.length,
      raw_items: v.stats.raw_items,
      ledger_items: v.stats.evidence_items,
      pct_sent: pct,
      prompt_tokens: v.stats.prompt_tokens,
      output_tokens: v.stats.output_tokens,
      total_tokens: v.stats.prompt_tokens + v.stats.output_tokens,
      est_cost_usd: v.stats.est_cost_usd,
      elapsed_ms: v.stats.elapsed_ms,
      top1_hit: v.top?.service === item.truth,
      mode: v.mode,
    };
    rows.push(row);
    console.log(
      `${String(row.services).padStart(2)} svcs | ${row.label.padEnd(26)} | raw=${String(row.raw_items).padStart(5)} | ledger=${String(row.ledger_items).padStart(2)} (${row.pct_sent.padStart(6)}) | tokens=${String(row.total_tokens).padStart(5)} | ${row.elapsed_ms} ms | ${row.top1_hit ? "HIT" : "MISS"}`,
    );
  }

  const outDir = join(process.cwd(), "eval");
  mkdirSync(outDir, { recursive: true });
  const md = [
    `# Kaval scale test (tokens & time vs. service count)`,
    ``,
    `Generated ${new Date().toISOString()}. Mode: ${noGemini ? "rule-based fallback (`--no-gemini`)" : `Gemini (${getDefaultModel()})`}.`,
    ``,
    `Reproduce:`,
    `- With Gemini: \`npm run eval:scale\``,
    `- Without Gemini (ledger reduction & deterministic latency only): \`npm run eval:scale -- --no-gemini\``,
    ``,
    `| Configuration | Provenance | Services | Raw items | Ledger items | % of raw | Prompt tokens | Output tokens | Total tokens | Est. cost | Latency (ms) | Top-1 |`,
    `|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|`,
    ...rows.map(
      (r) =>
        `| ${r.label} | ${r.provenance} | ${r.services} | ${r.raw_items} | ${r.ledger_items} | ${r.pct_sent} | ${r.prompt_tokens} | ${r.output_tokens} | ${r.total_tokens} | $${r.est_cost_usd} | ${r.elapsed_ms} | ${r.top1_hit ? "✅" : "❌"} (${r.mode}) |`,
    ),
    ``,
    `## Notes`,
    `- The evidence ledger caps focus at the top 4 suspects plus their earliest demoting dependency (\`buildLedger\` in \`src/lib/ledger.ts\`), so ledger items stay bounded even as cluster service count grows from 11 to 80.`,
    recorded.length
      ? `- Recorded Set A rows above come directly from \`src/fixtures/index.ts\`.`
      : `- No recorded Set A fixtures are registered in \`src/fixtures/index.ts\` yet; re-run \`npm run eval:scale\` after Set A lands to include recorded OpenTelemetry Demo scaling rows automatically.`,
  ].join("\n");
  writeFileSync(join(outDir, "scale.md"), md + "\n");
  console.log(`\nWrote eval/scale.md`);
})();
