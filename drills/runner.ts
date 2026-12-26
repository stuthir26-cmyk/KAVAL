/*
 * Automatic drill runner for the live evaluation. Like drill.sh, it sits outside Kaval
 * and talks to it only over HTTP, the way a person would.
 *
 * For each run: wait for a quiet shop, break it, release the decoy 30 s later, wait for
 * the real alert and Kaval's verdict, approve with a test approver account (L5: never),
 * measure recovery, reset, then save the run and the exact telemetry window as a
 * recorded incident (src/fixtures/recorded/).
 *
 *   KAVAL_URL=http://localhost:3000 KAVAL_CODE=<approver code> npx tsx drills/runner.ts L1 L2 L3 L4 L5 --repeat 3
 *   npx tsx drills/runner.ts L2 --quiet 60 --no-decoy     # a quick single run while tuning
 *
 * Then: npm run eval:live   (results table in eval/live/results.md)
 */
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(__dirname, "..");
const KAVAL = (process.env.KAVAL_URL ?? "http://localhost:3000").replace(/\/$/, "");
const CODE = process.env.KAVAL_CODE ?? "";
const args = process.argv.slice(2);
const num = (name: string, d: number) => {
  const i = args.indexOf(name);
  return i >= 0 ? Number(args[i + 1]) : d;
};
const DRILLS = args.filter((a, i) => /^L[1-5]$/.test(a) && !/^--/.test(args[i - 1] ?? ""));
const REPEAT = num("--repeat", 1);
const QUIET_S = num("--quiet", 480); // the plan: leave the shop untouched for 8 minutes
const DECOY = !args.includes("--no-decoy");

const TRUTH: Record<string, { service: string; cause_type: string; cause: string; fix: "undo" | "scale" | "none"; inject: string }> = {
  L1: { service: "checkout", cause_type: "bad_config", cause: "checkout was given a wrong address for payment", fix: "undo", inject: "drills/drill.sh L1" },
  L2: { service: "payment", cause_type: "crash", cause: "payment was switched off (0 copies)", fix: "scale", inject: "drills/drill.sh L2" },
  L3: { service: "cart", cause_type: "resource_exhaustion", cause: "cart's memory limit was cut", fix: "undo", inject: "drills/drill.sh L3" },
  L4: { service: "product-catalog", cause_type: "latency", cause: "product-catalog's CPU limit was cut", fix: "undo", inject: "drills/drill.sh L4" },
  L5: { service: "payment", cause_type: "other", cause: "the shop's built-in payment failure flag (a code fault)", fix: "none", inject: "drills/drill.sh L5" },
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const drill = (...a: string[]) => execFileSync(join(ROOT, "drills", "drill.sh"), a, { stdio: "inherit" });
let cookie = "";

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const r = await fetch(`${KAVAL}${path}`, { ...init, headers: { "content-type": "application/json", cookie, ...(init.headers ?? {}) } });
  const j = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(`${path}: ${r.status} ${j.error ?? ""}`);
  return j;
}

type Inc = { id: string; state: string; times: Record<string, string | undefined>; verdict?: { top: { service: string; cause_type: string } | null; mode: string; confidence: number }; action?: { apply_command: string; target?: { deployment: string } } | null; recovery?: { recovered_in_s?: number } };

async function incidents(): Promise<Inc[]> {
  return (await api<{ incidents: Inc[] }>("/api/live/incidents")).incidents;
}

async function waitFor<T>(what: string, timeoutS: number, fn: () => Promise<T | undefined>): Promise<T | undefined> {
  const end = Date.now() + timeoutS * 1000;
  while (Date.now() < end) {
    const v = await fn().catch(() => undefined);
    if (v) return v;
    await sleep(2000);
  }
  console.log(`   gave up waiting for ${what} after ${timeoutS} s`);
  return undefined;
}

const secs = (a?: string, b?: string) => (a && b ? Math.round((Date.parse(b) - Date.parse(a)) / 1000) : null);

async function runOnce(name: string, n: number) {
  const truth = TRUTH[name];
  console.log(`\n== ${name} run ${n}: ${truth.cause}`);
  // 1. Quiet shop: no open incident, then leave it alone.
  for (const i of await incidents()) if (!["recovered", "failed", "closed"].includes(i.state)) await api(`/api/live/incidents/${i.id}`, { method: "POST", body: JSON.stringify({ do: "close" }) }).catch(() => {});
  console.log(`   quiet period ${QUIET_S} s`);
  await sleep(QUIET_S * 1000);

  // 2. Break it, then the decoy.
  const faultAt = new Date().toISOString();
  drill(name);
  if (DECOY) {
    await sleep(30000);
    drill("decoy");
  }

  // 3. The real alert, then Kaval's verdict (nobody clicks anything).
  const opened = await waitFor("an alert", 420, async () => (await incidents()).find((i) => i.times.alert_at! > faultAt));
  let inc = opened && (await waitFor("a verdict", 300, async () => (await incidents()).find((i) => i.id === opened.id && !["open", "investigating"].includes(i.state))));

  // 4. Approve with the test account, except L5, which must get no fix at all.
  let wrongFix = false;
  if (inc?.action) {
    wrongFix = truth.fix === "none" || inc.action.target?.deployment !== truth.service;
    if (wrongFix) {
      console.log(`   wrong fix proposed: ${inc.action.apply_command}; blocking it`);
      await api(`/api/live/incidents/${inc.id}`, { method: "POST", body: JSON.stringify({ do: "block", note: "drill runner: wrong fix" }) }).catch(() => {});
    } else if (inc.state === "awaiting_approval") {
      await api(`/api/live/incidents/${inc.id}`, { method: "POST", body: JSON.stringify({ do: "approve" }) });
      inc = await waitFor("recovery", 300, async () => (await incidents()).find((i) => i.id === inc!.id && ["recovered", "not_recovered", "failed"].includes(i.state)));
    }
  }

  // 5. Save the run and the exact window as a recorded incident.
  const detail = inc ? await api<{ incident: Inc; telemetry?: { source: string } }>(`/api/live/incidents/${inc.id}?telemetry=1`).catch(() => undefined) : undefined;
  const final = detail?.incident ?? inc;
  const date = faultAt.slice(0, 10).replace(/-/g, "");
  const id = `R${name}-${date}-${String(n).padStart(2, "0")}-${faultAt.slice(11, 16).replace(":", "")}`;
  const row = {
    id,
    drill: name,
    run: n,
    decoy: DECOY,
    truth: truth.service,
    kaval_top: final?.verdict?.top?.service ?? "none",
    kaval_mode: final?.verdict?.mode ?? "none",
    correct: final?.verdict?.top?.service === truth.service,
    fix: final?.action?.apply_command ?? null,
    wrong_fix: wrongFix,
    state: final?.state ?? "no incident",
    fault_to_alert_s: secs(faultAt, final?.times.alert_at),
    alert_to_verdict_s: secs(final?.times.alert_at, final?.times.verdict_at),
    approval_to_recovery_s: secs(final?.times.approved_at, final?.times.recovered_at),
    recovered_in_s: final?.recovery?.recovered_in_s ?? null,
    fault_at: faultAt,
    incident: final?.id ?? null,
  };
  mkdirSync(join(ROOT, "eval", "live"), { recursive: true });
  appendFileSync(join(ROOT, "eval", "live", "runs.jsonl"), JSON.stringify(row) + "\n");
  console.log(`   ${row.correct ? "HIT " : "MISS"} kaval=${row.kaval_top} state=${row.state} alert ${row.fault_to_alert_s}s verdict ${row.alert_to_verdict_s}s recovery ${row.approval_to_recovery_s}s`);
  if (detail?.telemetry) {
    const telemetry = { ...detail.telemetry, source: `recorded: OTel Demo 2.1.3 live drill ${name}${DECOY ? " + email decoy" : ""}` };
    const scenario = {
      id,
      title: `${name}: ${truth.cause}${DECOY ? " (with email decoy)" : ""}`,
      fault_type: truth.cause_type,
      ...(DECOY ? { decoy: "email: a broken version released 30 s after the fault (old copy kept running)" } : {}),
      truth: { service: truth.service, cause_type: truth.cause_type, cause: truth.cause },
      provenance: `recorded: live drill ${name} run ${n} on ${faultAt} (drills/runner.ts)`,
      inject: truth.inject,
      telemetry,
    };
    writeFileSync(join(ROOT, "src", "fixtures", "recorded", `${id}.json`), JSON.stringify(scenario, null, 1) + "\n");
    writeRecordedIndex();
  }

  // 6. Reset for the next run.
  drill("reset", name);
  if (DECOY) drill("reset", "decoy");
  if (final && !["recovered", "failed", "closed"].includes(final.state)) await api(`/api/live/incidents/${final.id}`, { method: "POST", body: JSON.stringify({ do: "close" }) }).catch(() => {});
}

function writeRecordedIndex() {
  const dir = join(ROOT, "src", "fixtures", "recorded");
  const files = readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
  const v = (f: string) => `R_${f.replace(/\.json$/, "").replace(/[^A-Za-z0-9]/g, "_")}`;
  writeFileSync(
    join(dir, "index.ts"),
    [
      "// Set A: recorded telemetry windows from live drills (drills/runner.ts) and scripts/record-fixture.ts.",
      "// Generated by drills/runner.ts. Never put synthetic scenarios in this list.",
      'import type { Scenario } from "@/lib/types";',
      ...files.map((f) => `import ${v(f)} from "./${f}";`),
      "",
      `export const RECORDED_SCENARIOS: Scenario[] = [${files.map(v).join(", ")}] as unknown as Scenario[];`,
      "",
    ].join("\n"),
  );
}

(async () => {
  if (!DRILLS.length || !CODE) {
    console.log("usage: KAVAL_URL=... KAVAL_CODE=<approver code> npx tsx drills/runner.ts L1 L2 ... [--repeat 3] [--quiet 480] [--no-decoy]");
    process.exit(1);
  }
  const r = await fetch(`${KAVAL}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: CODE }) });
  if (!r.ok) throw new Error(`sign-in failed: ${r.status}`);
  cookie = (r.headers.get("set-cookie") ?? "").split(";")[0];
  for (let n = 1; n <= REPEAT; n++) for (const d of DRILLS) await runOnce(d, n);
  console.log("\nDone. Run: npm run eval:live");
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
