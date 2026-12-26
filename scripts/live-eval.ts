/*
 * Live evaluation report: reads the drill runs (eval/live/runs.jsonl, written by
 * drills/runner.ts) and their recorded telemetry, and writes eval/live/results.md.
 *
 * Kaval with Gemini = the answer Kaval gave live. Kaval on rules only and the baselines
 * are re-run here on the exact same recorded windows. Live results are kept in their own
 * table and never added to the synthetic results.
 *
 *   npm run eval:live
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { RECORDED_SCENARIOS } from "../src/fixtures/recorded";
import { investigate } from "../src/lib/investigate";
import { baselineLatestChange, baselineMostAlerts } from "../src/lib/baselines";

const DIR = join(__dirname, "..", "eval", "live");

interface Run {
  id: string;
  drill: string;
  run: number;
  decoy: boolean;
  truth: string;
  kaval_top: string;
  kaval_mode: string;
  correct: boolean;
  fix: string | null;
  wrong_fix: boolean;
  state: string;
  fault_to_alert_s: number | null;
  alert_to_verdict_s: number | null;
  approval_to_recovery_s: number | null;
}

const median = (xs: (number | null)[]) => {
  const v = xs.filter((x): x is number => typeof x === "number").sort((a, b) => a - b);
  if (!v.length) return "–";
  const m = v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
  return `${Math.round(m)} s`;
};

(async () => {
  const file = join(DIR, "runs.jsonl");
  if (!existsSync(file)) {
    console.log("No live runs yet. Run drills/runner.ts on the cluster first.");
    return;
  }
  const runs = readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as Run);
  const rows: (Run & { rules: string; b2: string; b3: string })[] = [];
  for (const r of runs) {
    const s = RECORDED_SCENARIOS.find((x) => x.id === r.id);
    let rules = "not recorded";
    let b2 = "–";
    let b3 = "–";
    if (s) {
      const v = await investigate(structuredClone(s.telemetry), { useGemini: false });
      rules = v.top?.service ?? "none";
      b2 = baselineMostAlerts(s.telemetry).ranked[0] ?? "none";
      b3 = baselineLatestChange(s.telemetry).ranked[0] ?? "none";
    }
    rows.push({ ...r, rules, b2, b3 });
  }
  const n = rows.length;
  const count = (f: (r: (typeof rows)[number]) => boolean) => `${rows.filter(f).length}/${n}`;
  const md = [
    "# Kaval live evaluation (OTel Demo 2.1.3, real faults)",
    "",
    `Generated ${new Date().toISOString()} from ${n} drill runs. Live results only: never added to the synthetic table.`,
    "",
    "| | Correct service | Notes |",
    "|---|---|---|",
    `| **Kaval, as run live** | ${count((r) => r.correct)} | mode per run below |`,
    `| Kaval on rules only (same windows) | ${count((r) => r.rules === r.truth)} | no Gemini |`,
    `| B2 most alerts | ${count((r) => r.b2 === r.truth)} | |`,
    `| B3 latest change wins | ${count((r) => r.b3 === r.truth)} | the email decoy is the newest change in every decoy run |`,
    "",
    `Wrong fixes proposed: ${rows.filter((r) => r.wrong_fix).length} (target 0). L5 runs with a fix proposed: ${rows.filter((r) => r.drill === "L5" && r.fix).length} (must be 0).`,
    `Median fault to alert: ${median(rows.map((r) => r.fault_to_alert_s))}. Alert to verdict: ${median(rows.map((r) => r.alert_to_verdict_s))}. Approval to recovery: ${median(rows.map((r) => r.approval_to_recovery_s))}.`,
    "",
    "## Every run, including the misses",
    "",
    "| Run | Drill | True cause | Kaval live | Rules only | B2 | B3 | Fix | Outcome | Alert / verdict / recovery |",
    "|---|---|---|---|---|---|---|---|---|---|",
    ...rows.map(
      (r) =>
        `| ${r.id} | ${r.drill} | ${r.truth} | ${r.correct ? "✅" : "❌"} ${r.kaval_top} (${r.kaval_mode}) | ${r.rules === r.truth ? "✅" : "❌"} ${r.rules} | ${r.b2 === r.truth ? "✅" : "❌"} ${r.b2} | ${r.b3 === r.truth ? "✅" : "❌"} ${r.b3} | ${r.fix ? `\`${r.fix.replace(/ -n \S+$/, "")}\`${r.wrong_fix ? " (wrong)" : ""}` : "none"} | ${r.state.replace("_", " ")} | ${r.fault_to_alert_s ?? "–"} / ${r.alert_to_verdict_s ?? "–"} / ${r.approval_to_recovery_s ?? "–"} s |`,
    ),
  ].join("\n");
  writeFileSync(join(DIR, "results.md"), md + "\n");
  console.log(md);
})();
