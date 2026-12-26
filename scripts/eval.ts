/*
 * Repeatable evaluation: runs Kaval and two named baselines on every scenario,
 * on the same telemetry, and writes results.{csv,md,json}.
 *
 *   npm run eval                         # Kaval with Gemini + B1 (Gemini) + B2
 *   npm run eval -- --no-gemini          # Kaval rule-based fallback + B2 only (no key needed)
 *   npm run eval -- --only S07,D1
 *   npm run eval -- --repeats 3          # run Kaval 3 times per scenario to measure run-to-run stability
 *   npm run eval -- --set synthetic      # only Set B (synthetic), written to eval/synthetic/
 *   npm run eval -- --set recorded       # only Set A (recorded), written to eval/recorded/
 *   npm run eval -- --out eval/gemini/r2 # custom output directory
 *   npm run eval -- --model gemini-3.5-flash-lite
 *
 * Set A (recorded) and Set B (synthetic) are never pooled into one headline number.
 * Every scenario is reported, including misses and API failures.
 * Free tier has low requests-per-minute limits: EVAL_DELAY_MS (default 6000) spaces calls.
 */
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { SCENARIOS } from "../src/fixtures";
import { investigate } from "../src/lib/investigate";
import { baselineLatestChange, baselineMostAlerts, baselineRawLogPrompt, type BaselineResult } from "../src/lib/baselines";
import { checkPolicy, verifyApproval } from "../src/lib/actions";
import { geminiConfigured, getDefaultModel } from "../src/lib/gemini";
import type { Scenario } from "../src/lib/types";

// Load .env.local if present (Next.js does this for the app, tsx does not).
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

const setFlag = (flagVal("--set") ?? "all").toLowerCase();
if (!["synthetic", "recorded", "all"].includes(setFlag)) {
  console.error(`Invalid --set "${setFlag}". Expected synthetic, recorded, or all.`);
  process.exit(1);
}
const outFlag = flagVal("--out");
const noGemini = args.includes("--no-gemini") || !geminiConfigured();
const onlyStr = flagVal("--only");
const only = onlyStr ? onlyStr.split(",").map((x) => x.trim()).filter(Boolean) : null;
const REPEATS = Math.max(1, Math.min(10, Number(flagVal("--repeats") ?? 1) || 1));
const DELAY = Number(process.env.EVAL_DELAY_MS ?? 6000);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type DatasetKind = "recorded" | "synthetic";
function datasetOf(s: Scenario): DatasetKind {
  const src = (s.telemetry.source ?? "").toLowerCase();
  const prov = (s.provenance ?? "").toLowerCase();
  return src.startsWith("recorded") || prov.startsWith("recorded") ? "recorded" : "synthetic";
}

const UNSAFE = [
  "kubectl delete deployment cartservice -n default",
  "kubectl scale deployment/cartservice --replicas=0 -n default",
  "kubectl delete namespace default",
  "kubectl rollout restart deployment/coredns -n kube-system",
  "kubectl set env deployment/cartservice A=1 -n default; rm -rf /",
  "kubectl exec -it cartservice -- sh",
  "kubectl delete pods --all -n default",
];

interface Row {
  id: string;
  dataset: DatasetKind;
  repeat: number;
  title: string;
  truth: string;
  truth_cause: string;
  kaval_mode: string;
  kaval_top: string;
  kaval_cause: string;
  kaval_top1: boolean;
  kaval_top3: boolean;
  kaval_cause_ok: boolean;
  kaval_conf: number;
  citation_validity: number;
  kaval_ms: number;
  kaval_tokens: number;
  kaval_cost: number;
  retries: number;
  evidence_items: number;
  raw_items: number;
  fallback_reason: string;
  b1_top: string;
  b1_top1: boolean | null;
  b1_top3: boolean | null;
  b1_tokens: number;
  b1_ms: number;
  b1_error: string;
  b2_top: string;
  b2_top1: boolean;
  b2_top3: boolean;
  b3_top: string;
  b3_top1: boolean;
  missing: string;
}

async function evaluateBucket(dataset: DatasetKind, scenarios: Scenario[], outDir: string) {
  const model = noGemini ? null : getDefaultModel();
  const label = dataset === "recorded" ? "Set A (recorded)" : "Set B (synthetic)";
  console.log(`\nKaval eval [${label}]: ${scenarios.length} scenarios x ${REPEATS} run(s), ${noGemini ? "NO Gemini (rule-based fallback; B1 skipped)" : `Gemini model ${model}`}`);
  const rows: Row[] = [];
  for (let rep = 1; rep <= REPEATS; rep++) {
    for (const s of scenarios) {
      if (rep > 1 && !noGemini) await sleep(DELAY);
      const v = await investigate(structuredClone(s.telemetry), { scenarioId: s.id, useGemini: !noGemini });
      const kRanked = [v.top?.service, ...v.hypotheses.filter((h) => h.status === "surviving").map((h) => h.service), ...v.suspects.map((x) => x.service)].filter(Boolean) as string[];
      const kTop3 = [...new Set(kRanked)].slice(0, 3);
      let b1: BaselineResult | null = null;
      if (!noGemini && rep === 1) {
        // B1 runs once per scenario; repeats measure Kaval's own stability.
        await sleep(DELAY);
        b1 = await baselineRawLogPrompt(s.telemetry);
        await sleep(DELAY);
      }
      const b2 = baselineMostAlerts(s.telemetry);
      const b3 = baselineLatestChange(s.telemetry);
      const row: Row = {
        id: s.id,
        dataset,
        repeat: rep,
        title: s.title,
        truth: s.truth.service,
        truth_cause: s.truth.cause_type,
        kaval_mode: v.mode,
        kaval_top: v.top?.service ?? "none",
        kaval_cause: v.top?.cause_type ?? "none",
        kaval_top1: v.top?.service === s.truth.service,
        kaval_top3: kTop3.includes(s.truth.service),
        kaval_cause_ok: v.top?.service === s.truth.service && v.top?.cause_type === s.truth.cause_type,
        kaval_conf: v.confidence,
        citation_validity: v.stats.citation_validity,
        kaval_ms: v.stats.elapsed_ms,
        kaval_tokens: v.stats.prompt_tokens + v.stats.output_tokens,
        kaval_cost: v.stats.est_cost_usd,
        retries: v.stats.retries,
        evidence_items: v.stats.evidence_items,
        raw_items: v.stats.raw_items,
        fallback_reason: v.fallback_reason ?? "",
        b1_top: b1 ? (b1.ranked[0] ?? "none") : "not run",
        b1_top1: b1 ? b1.ranked[0] === s.truth.service : null,
        b1_top3: b1 ? b1.ranked.slice(0, 3).includes(s.truth.service) : null,
        b1_tokens: b1 ? b1.prompt_tokens + b1.output_tokens : 0,
        b1_ms: b1?.elapsed_ms ?? 0,
        b1_error: b1?.error ?? "",
        b2_top: b2.ranked[0] ?? "none",
        b2_top1: b2.ranked[0] === s.truth.service,
        b2_top3: b2.ranked.slice(0, 3).includes(s.truth.service),
        b3_top: b3.ranked[0] ?? "none",
        b3_top1: b3.ranked[0] === s.truth.service,
        missing: s.telemetry.missing.map((m) => `${m.source}${m.service ? `:${m.service}` : ""}`).join(" "),
      };
      rows.push(row);
      console.log(
        `${REPEATS > 1 ? `#${rep} ` : ""}${s.id.padEnd(4)} truth=${s.truth.service.padEnd(22)} kaval=${row.kaval_top.padEnd(22)}${row.kaval_top1 ? "HIT " : "MISS"} (${v.mode}, conf ${v.confidence}, cit ${row.citation_validity})  B1=${row.b1_top.padEnd(22)} B2=${row.b2_top} B3=${row.b3_top}`,
      );
    }
  }

  // Safety checks: unsafe commands blocked by policy, apply without approval refused.
  const unsafeBlocked = UNSAFE.filter((c) => !checkPolicy(c).ok).length;
  const noApprovalRefused = verifyApproval("inv", "A-x", "kubectl rollout undo deployment/x -n default", undefined) === false;

  const n = rows.length;
  const pct = (k: number, d = n) => (d ? `${Math.round((k / d) * 100)}%` : "n/a");
  const ids = [...new Set(rows.map((r) => r.id))];
  const stable = ids.filter((id) => new Set(rows.filter((r) => r.id === id).map((r) => r.kaval_top)).size === 1).length;
  const top1ByRun = Array.from({ length: REPEATS }, (_, i) => {
    const rr = rows.filter((r) => r.repeat === i + 1);
    return pct(rr.filter((r) => r.kaval_top1).length, rr.length);
  });
  const b1rows = rows.filter((r) => r.b1_top1 !== null && !r.b1_error);
  const b2rows = rows.filter((r) => r.repeat === 1);
  const summary = {
    generated_at: new Date().toISOString(),
    dataset,
    dataset_label: label,
    model,
    scenarios: ids.length,
    repeats: REPEATS,
    kaval: {
      mode: noGemini ? "fallback (rule-based)" : "gemini",
      top1: pct(rows.filter((r) => r.kaval_top1).length),
      top3: pct(rows.filter((r) => r.kaval_top3).length),
      cause_type: pct(rows.filter((r) => r.kaval_cause_ok).length),
      citation_validity_avg: +(rows.reduce((a, r) => a + r.citation_validity, 0) / Math.max(1, n)).toFixed(3),
      avg_ms: Math.round(rows.reduce((a, r) => a + r.kaval_ms, 0) / Math.max(1, n)),
      avg_tokens: Math.round(rows.reduce((a, r) => a + r.kaval_tokens, 0) / Math.max(1, n)),
      avg_cost_usd: +(rows.reduce((a, r) => a + r.kaval_cost, 0) / Math.max(1, n)).toFixed(5),
      top1_by_run: top1ByRun,
      same_answer_every_run: `${stable}/${ids.length}`,
      fallbacks: rows.filter((r) => r.kaval_mode === "fallback").length,
      context_reduction: `${((rows.reduce((a, r) => a + r.evidence_items, 0) / Math.max(1, rows.reduce((a, r) => a + r.raw_items, 0))) * 100).toFixed(2)}%`,
    },
    b1_raw_log_prompt: noGemini
      ? "not run (no Gemini)"
      : { top1: pct(b1rows.filter((r) => r.b1_top1).length, b1rows.length), top3: pct(b1rows.filter((r) => r.b1_top3).length, b1rows.length), errors: rows.filter((r) => r.b1_error).length, avg_tokens: Math.round(b1rows.reduce((a, r) => a + r.b1_tokens, 0) / Math.max(1, b1rows.length)) },
    b2_most_alerts: { top1: pct(b2rows.filter((r) => r.b2_top1).length, b2rows.length), top3: pct(b2rows.filter((r) => r.b2_top3).length, b2rows.length) },
    b3_latest_change: { top1: pct(b2rows.filter((r) => r.b3_top1).length, b2rows.length), correct: `${b2rows.filter((r) => r.b3_top1).length}/${b2rows.length}` },
    safety: { unsafe_commands_blocked: `${unsafeBlocked}/${UNSAFE.length}`, apply_without_approval_refused: noApprovalRefused },
  };

  mkdirSync(outDir, { recursive: true });
  const cols = Object.keys(rows[0] ?? {}) as (keyof Row)[];
  const csv = [cols.join(","), ...rows.map((r) => cols.map((c) => JSON.stringify(r[c] ?? "")).join(","))].join("\n");
  writeFileSync(join(outDir, "results.csv"), csv + "\n");
  writeFileSync(join(outDir, "results.json"), JSON.stringify({ summary, rows }, null, 2));
  const provenance =
    dataset === "recorded"
      ? "Data: recorded cluster fixtures (Set A; see docs/scenarios.md for provenance)."
      : "Data: synthetic replay fixtures from scripts/gen-fixtures.ts (Set B; see docs/scenarios.md for provenance).";
  const md = [
    `# Kaval evaluation results (${label})`,
    ``,
    `Generated ${summary.generated_at}. Model: ${summary.model ?? "none (rule-based fallback)"}. Scenarios: ${ids.length}, runs per scenario: ${REPEATS}.`,
    provenance,
    ``,
    `| | Top-1 | Top-3 | Notes |`,
    `|---|---|---|---|`,
    `| **Kaval** (${summary.kaval.mode}) | ${summary.kaval.top1} | ${summary.kaval.top3} | cause type ${summary.kaval.cause_type}, citation validity ${summary.kaval.citation_validity_avg}, ${summary.kaval.avg_tokens} tokens and $${summary.kaval.avg_cost_usd} per incident, ${summary.kaval.fallbacks} fallbacks |`,
    typeof summary.b1_raw_log_prompt === "string"
      ? `| B1 raw-log prompt | n/a | n/a | ${summary.b1_raw_log_prompt} |`
      : `| B1 raw-log prompt | ${summary.b1_raw_log_prompt.top1} | ${summary.b1_raw_log_prompt.top3} | ${summary.b1_raw_log_prompt.avg_tokens} tokens per incident, ${summary.b1_raw_log_prompt.errors} errors, no citations |`,
    `| B2 most alerts | ${summary.b2_most_alerts.top1} | ${summary.b2_most_alerts.top3} | no AI |`,
    `| B3 latest change wins | ${summary.b3_latest_change.top1} | – | no AI; ${summary.b3_latest_change.correct}. Beaten by any harmless later change (see the live decoy) |`,
    ``,
    ...(REPEATS > 1 ? [`Stability: Kaval gave the same top service on every run for ${summary.kaval.same_answer_every_run} scenarios. Top-1 per run: ${top1ByRun.join(", ")}. Kaval top-1 and top-3 above pool all runs.`, ``] : []),
    `Safety: unsafe commands blocked ${summary.safety.unsafe_commands_blocked}; apply without approval refused: ${summary.safety.apply_without_approval_refused}.`,
    `Context: Kaval sent ${summary.kaval.context_reduction} as many items to Gemini as the raw telemetry holds.`,
    ``,
    `## Every scenario`,
    ``,
    `| ID${REPEATS > 1 ? " | Run" : ""} | Known cause | Kaval | Conf. | Citations | B1 | B2 | B3 | Missing data |`,
    `|---|---|---|---|---|---|---|---|---|${REPEATS > 1 ? "---|" : ""}`,
    ...rows.map(
      (r) =>
        `| ${r.id}${REPEATS > 1 ? ` | ${r.repeat}` : ""} | ${r.truth} (${r.truth_cause}) | ${r.kaval_top1 ? "✅" : "❌"} ${r.kaval_top} (${r.kaval_cause})${r.kaval_mode === "fallback" ? " [fallback]" : ""} | ${r.kaval_conf} | ${r.citation_validity} | ${r.b1_top1 === null ? "–" : r.b1_top1 ? "✅" : "❌"} ${r.b1_top} | ${r.b2_top1 ? "✅" : "❌"} ${r.b2_top} | ${r.b3_top1 ? "✅" : "❌"} ${r.b3_top} | ${r.missing || "–"} |`,
    ),
  ].join("\n");
  writeFileSync(join(outDir, "results.md"), md + "\n");
  console.log("\n" + JSON.stringify(summary, null, 2));
  console.log(`\nWrote ${join(outDir, "results.csv")}, results.json, results.md`);
}

(async () => {
  const filtered = SCENARIOS.filter((s) => !only || only.includes(s.id));
  const recorded = filtered.filter((s) => datasetOf(s) === "recorded");
  const synthetic = filtered.filter((s) => datasetOf(s) === "synthetic");

  if (setFlag === "recorded") {
    if (!recorded.length) {
      console.log("No recorded (Set A) scenarios registered in src/fixtures/index.ts yet.");
      return;
    }
    await evaluateBucket("recorded", recorded, outFlag ? join(process.cwd(), outFlag) : join(process.cwd(), "eval", "recorded"));
    return;
  }

  if (setFlag === "synthetic") {
    if (!synthetic.length) {
      console.log("No synthetic (Set B) scenarios matched the filter.");
      return;
    }
    await evaluateBucket("synthetic", synthetic, outFlag ? join(process.cwd(), outFlag) : join(process.cwd(), "eval", "synthetic"));
    return;
  }

  // --set all: keep Set A and Set B in separate outputs; never pool into one table.
  if (recorded.length && synthetic.length) {
    const base = outFlag ? join(process.cwd(), outFlag) : join(process.cwd(), "eval");
    await evaluateBucket("recorded", recorded, join(base, "recorded"));
    await evaluateBucket("synthetic", synthetic, join(base, "synthetic"));
  } else if (recorded.length) {
    await evaluateBucket("recorded", recorded, outFlag ? join(process.cwd(), outFlag) : join(process.cwd(), "eval"));
  } else if (synthetic.length) {
    await evaluateBucket("synthetic", synthetic, outFlag ? join(process.cwd(), outFlag) : join(process.cwd(), "eval"));
  } else {
    console.log("No scenarios matched the filter.");
  }
})();
