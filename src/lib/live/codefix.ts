// When a bad release caused the outage, undoing it stops the damage but also removes the new
// feature. Here Gemini writes the lasting fix: a patch for the released file and a test.
//
//   writing -> ready -> shipping -> checking -> live
//          \-> gave_up                       \-> not_healthy
//
// Gemini never runs anything and nothing it writes is trusted. In a container with no network:
//   1. its test must FAIL on the broken code, so it really catches this bug
//   2. its test must pass on the patch
//   3. the project's own tests must pass on the patch
//   4. Kaval's contract check (written by people) must pass on the patch
// Then an approver reads the patch and ships it. On by KAVAL_CODE_FIX=true (Atlas demo only).

import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { generateJson, getDefaultModel, newUsage, type Usage } from "../gemini";
import { looksLikeInstructions, PromptGuard } from "../prompt-guard";
import { redact } from "../redact";
import { appendAudit, loadDoc, saveDoc } from "../store";
import type { Telemetry } from "../types";
import { company, type CompanyId } from "./company";
import { kubectl, NAMESPACE, type K8sDeployment } from "./k8s";
import { giveUpMs, patchWatchMs, tickMs } from "./timing";
import { expectKavalChange } from "./watcher";

const run = promisify(execFile);
const ATTEMPTS = 3;
/** Where the company keeps its code, and the one file Gemini may patch. */
function target() {
  const c = company();
  if (!c) throw new Error("KAVAL_COMPANY is not set.");
  return { id: c.id as CompanyId, dir: resolve("deploy", c.id), image: c.image, base: c.base, service: c.patch.service, file: c.patch.file, stem: c.patch.file.replace(/\.mjs$/, "") };
}
const RELEASES = () => resolve(process.env.KAVAL_RELEASES_DIR || ".kaval/atlas/releases");
const FIXES = () => resolve(process.env.KAVAL_DATA_DIR || ".kaval", "fixes");

export interface Check {
  name: string;
  ok: boolean;
  output: string;
}
export interface CodeFix {
  incident_id: string;
  state: "writing" | "ready" | "gave_up" | "shipping" | "checking" | "live" | "not_healthy";
  service: string;
  file: string;
  bad_image: string;
  model: string;
  explanation?: string;
  diff?: string;
  test?: string;
  checks: Check[];
  attempts: number;
  /** Fingerprint of the exact code that passed the checks; only this code can be shipped. */
  code_hash?: string;
  image?: string;
  usage?: Usage;
  approved_by?: string;
  error?: string;
  updated_at: string;
  log: { ts: string; text: string }[];
}

export const codeFixOn = () => process.env.KAVAL_CODE_FIX === "true" && process.env.KAVAL_LIVE === "true" && company() !== null;

const g = globalThis as unknown as { __kavalFixes?: Map<string, CodeFix> };
const active = (g.__kavalFixes ??= new Map());

export async function getCodeFix(id: string): Promise<CodeFix | null> {
  const here = active.get(id);
  if (here) return here;
  const saved = await loadDoc<CodeFix>(`codefix:${id}`);
  // Work that was running when Kaval stopped is not running any more.
  if (saved?.state === "writing") return { ...saved, state: "gave_up", error: "Kaval restarted while Gemini was writing this fix." };
  if (saved && (saved.state === "shipping" || saved.state === "checking")) return { ...saved, state: "not_healthy", error: "Kaval restarted before it could confirm this release. Check the service yourself." };
  return saved;
}

async function save(f: CodeFix, text?: string) {
  f.updated_at = new Date().toISOString();
  if (text) f.log.push({ ts: f.updated_at, text });
  await saveDoc(`codefix:${f.incident_id}`, f);
}

/** The release image that this incident's change put on the service, if Kaval has its source. */
export function releaseOf(t: Pick<Telemetry, "changes">, service: string): string | null {
  const { image, file } = target();
  const change = [...t.changes].reverse().find((c) => c.service === service && c.kind === "deploy" && !c.settled);
  const [, name, tag] = change?.detail.match(/^image ([a-z]+):([a-z]+-[0-9a-f]{8})$/) ?? [];
  return name === image && existsSync(join(RELEASES(), tag, file)) ? tag : null;
}

/** Why Gemini's files may not even be run in the sandbox, or null. The patch must stay a pure calculation. */
export function rejectCode(source: string, test: string, file = "pricing.mjs"): string | null {
  if (!source.trim() || !test.trim()) return "The patch or the test is empty.";
  if (source.length > 6000 || test.length > 6000) return "The patch or the test is too long.";
  const banned = source.match(/\b(import|require|process|globalThis|global|fetch|eval|Function|constructor|WebAssembly|while)\b/);
  if (banned) return `The patch may not use "${banned[1]}": this file must stay a pure calculation.`;
  for (const m of test.matchAll(/\bfrom\s*["']([^"']+)["']|\bimport\s*\(?\s*["']([^"']+)["']/g)) {
    if (!["node:test", "node:assert", "node:assert/strict", `./${file}`].includes(m[1] ?? m[2])) return `The test may not import "${m[1] ?? m[2]}".`;
  }
  if (!test.includes(`./${file}`)) return `The test does not import ./${file}.`;
  return null;
}

/** Runs one file with no network, no write access, no secrets and little memory. */
async function sandbox(dir: string, args: string[]): Promise<{ ok: boolean; output: string }> {
  const name = `kaval-check-${randomUUID().slice(0, 8)}`;
  const limits = ["--network", "none", "--read-only", "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--user", "1000", "--memory", "128m", "--pids-limit", "64", "--cpus", "1"];
  const clean = (s: string) => redact(s).trim().slice(-1500);
  try {
    const r = await run("docker", ["run", "--rm", "--name", name, ...limits, "-v", `${dir}:/work:ro`, "-w", "/work", process.env.KAVAL_SANDBOX_IMAGE || target().base, "timeout", "15", "node", ...args], { timeout: 40000, encoding: "utf8" });
    return { ok: true, output: clean(r.stdout + r.stderr) };
  } catch (e) {
    const x = e as { code?: number | string; stdout?: string; stderr?: string; message: string };
    // 125-127 and non-numbers mean the sandbox itself failed. That proves nothing about the code.
    if (typeof x.code !== "number" || x.code >= 125) {
      await run("docker", ["rm", "-f", name]).catch(() => {});
      throw new Error(`The test container did not run: ${clean(x.stderr || x.message).slice(0, 200)}`);
    }
    return { ok: false, output: clean((x.stdout ?? "") + (x.stderr ?? "")) };
  }
}

const TEST_ARGS = ["--test", "--test-reporter=tap"];
/** A test tool that could not start proves nothing, so read the counts it printed, not only its exit code. */
export const testsFailed = (r: { ok: boolean; output: string }) => !r.ok && /^# fail [1-9]/m.test(r.output);
export const testsPassed = (r: { ok: boolean; output: string }) => r.ok && /^# pass [1-9]/m.test(r.output) && /^# fail 0$/m.test(r.output);

async function checkPatch(dir: string, brokenFile: string, source: string, test: string): Promise<Check[]> {
  const { dir: code, file, stem } = target();
  const ownTest = `${stem}.test.mjs`;
  const put = (sub: string, files: Record<string, string>) => {
    mkdirSync(join(dir, sub), { recursive: true });
    for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, sub, name), body);
  };
  const own = readFileSync(join(code, ownTest), "utf8");
  put("before", { [file]: readFileSync(brokenFile, "utf8"), "fix.test.mjs": test });
  put("after", { [file]: source, "fix.test.mjs": test, [ownTest]: own });
  cpSync(brokenFile, join(dir, "after", "broken.mjs"));
  cpSync(join(code, file), join(dir, "after", "original.mjs"));
  cpSync(join(code, `${stem}.contract.mjs`), join(dir, "after", "contract.mjs"));
  const [before, after, project, contract] = await Promise.all([
    sandbox(join(dir, "before"), [...TEST_ARGS, "fix.test.mjs"]),
    sandbox(join(dir, "after"), [...TEST_ARGS, "fix.test.mjs"]),
    sandbox(join(dir, "after"), [...TEST_ARGS, ownTest]),
    sandbox(join(dir, "after"), ["contract.mjs"]),
  ]);
  return [
    { name: "Gemini's test fails on the broken release, so it catches the bug", ok: testsFailed(before), output: before.output },
    { name: "Gemini's test passes on the patch", ok: testsPassed(after), output: after.output },
    { name: "The project's own tests pass on the patch", ok: testsPassed(project), output: project.output },
    { name: "Kaval's own rules, written by people, pass on the patch", ok: contract.ok, output: contract.output || "Every rule passed." },
  ];
}

const SYSTEM = (file: string) => `You fix one JavaScript file that broke in production. Make the smallest change that repairs the cause.
Rules:
- Return the whole corrected file, keeping every export, comment and behaviour that already works.
- The file must stay a pure calculation: no imports, no process, no network, no loops that may not end.
- Follow the release notes for what the feature should do. Do not remove the feature.
- Also return one test file using node:test and node:assert/strict that imports from "./${file}". It must fail on the broken file and pass on yours, and check the exact expected value.
- In "explanation" say in at most two plain sentences what was wrong and what you changed.`;
const SCHEMA = {
  type: "object",
  properties: { explanation: { type: "string" }, fixed_file: { type: "string" }, test_file: { type: "string" } },
  required: ["explanation", "fixed_file", "test_file"],
};

/** Starts writing a fix, once per incident. Changes nothing on the cluster. */
export async function startCodeFix(incidentId: string, service: string, t: Telemetry): Promise<CodeFix | null> {
  if (!codeFixOn() || service !== target().service) return null;
  const tag = releaseOf(t, service);
  if (!tag || active.has(incidentId)) return null;
  const f: CodeFix = { incident_id: incidentId, state: "writing", service, file: target().file, bad_image: `${target().image}:${tag}`, model: getDefaultModel(), checks: [], attempts: 0, updated_at: "", log: [] };
  active.set(incidentId, f);
  await save(f, `Gemini is reading the crash and the code of ${f.bad_image}.`);
  void write(f, tag, t).catch(async (e) => {
    f.state = "gave_up";
    f.error = (e as Error).message.slice(0, 300);
    await save(f, `No code fix: ${f.error}`);
  });
  return f;
}

async function write(f: CodeFix, tag: string, t: Telemetry) {
  const brokenFile = join(RELEASES(), tag, f.file);
  const broken = readFileSync(brokenFile, "utf8");
  const notes = readFileSync(join(RELEASES(), tag, "notes.txt"), "utf8").trim();
  // Code cannot be escaped without changing it, so suspicious code is refused instead.
  if (broken.split("\n").some(looksLikeInstructions)) throw new Error("The released code contains text that reads like instructions to an AI.");
  const errors = [...new Set(t.logs.filter((l) => l.service === f.service && l.level === "ERROR").map((l) => l.msg.replace(/ \(REQ-[^)]*\)$/, "")))].slice(0, 5);
  const guard = new PromptGuard();
  const fence = (label: string, lines: string[]) => `${label}:\n${guard.wrap(lines.join("\n"))}`;
  const base = [
    fence("release notes", [guard.text(redact(notes || "none"), "the release notes")]),
    fence("error log of the running release", errors.map((x) => guard.text(redact(x), "the error log"))),
    fence(`${f.file} as released`, [redact(broken)]),
    fence(`${f.file} before the release`, [readFileSync(join(target().dir, f.file), "utf8")]),
  ].join("\n\n");
  const usage = (f.usage = newUsage());
  let feedback = "";
  for (let n = 1; n <= ATTEMPTS; n++) {
    f.attempts = n;
    const r = await generateJson<{ explanation: string; fixed_file: string; test_file: string }>({ system: SYSTEM(f.file) + guard.rule, prompt: base + feedback, schema: SCHEMA, usage });
    const source = String(r.fixed_file ?? "").trimEnd() + "\n";
    const test = String(r.test_file ?? "").trimEnd() + "\n";
    const refused = rejectCode(source, test, f.file);
    let problem = refused;
    f.checks = [];
    if (!refused) {
      await save(f, `Gemini wrote a patch and a test (attempt ${n}). Checking them in a container with no network.`);
      const dir = join(FIXES(), f.incident_id, String(n));
      f.checks = await checkPatch(dir, brokenFile, source, test);
      const failed = f.checks.filter((c) => !c.ok);
      if (!failed.length) {
        f.code_hash = createHash("sha256").update(source).digest("hex");
        f.image = `${target().image}:fix-${f.code_hash.slice(0, 8)}`;
        f.explanation = redact(String(r.explanation)).slice(0, 500);
        f.test = test;
        f.diff = await diffOf(brokenFile, join(dir, "after", f.file));
        f.state = "ready";
        await save(f, "All four checks passed. The patch waits for an approver.");
        return;
      }
      problem = failed.map((c) => `${c.name}: NO\n${c.output.slice(-700)}`).join("\n\n");
    }
    await save(f, `Attempt ${n} was refused${refused ? `: ${refused}` : ` by ${f.checks.filter((c) => !c.ok).length} check(s)`}.`);
    feedback = `\n\nYour previous answer was refused.\n${fence("your previous file", [source])}\n${fence("your previous test", [test])}\n${fence("why it was refused", (problem ?? "").split("\n").map((x) => guard.text(redact(x), "the test output")))}\nCorrect it.`;
  }
  f.state = "gave_up";
  f.error = `Gemini's patch did not pass the checks in ${ATTEMPTS} attempts.`;
  await save(f, f.error);
}

async function diffOf(a: string, b: string): Promise<string> {
  // git exits with 1 when the files differ, which is the normal case here.
  const out = await run("git", ["diff", "--no-index", "--no-color", "-U2", a, b], { encoding: "utf8" }).then((r) => r.stdout, (e: { stdout?: string }) => e.stdout ?? "");
  return out.split("\n").filter((l) => !/^(diff|index|---|\+\+\+)/.test(l)).join("\n").trim();
}

export type ShipResult = { ok: true; fix: CodeFix } | { ok: false; status: number; error: string };

/** Ships the checked patch after a person approved it. The caller has verified the role and the incident state. */
export async function shipCodeFix(id: string, by: string, errorRate: (service: string) => Promise<number | null>): Promise<ShipResult> {
  const f = await getCodeFix(id);
  if (!f) return { ok: false, status: 404, error: "There is no code fix for this incident." };
  if (f.state !== "ready" || !f.code_hash || !f.image) return { ok: false, status: 409, error: f.approved_by ? `Already approved by ${f.approved_by}. An approval works once.` : "This code fix is not ready to ship." };
  // Lock before any await, so two approvals cannot both ship.
  f.state = "shipping";
  f.approved_by = by;
  active.set(id, f);
  const refuse = async (status: number, error: string): Promise<ShipResult> => {
    f.state = "ready";
    f.approved_by = undefined;
    await save(f, `${by}'s approval did not go through: ${error}`);
    return { ok: false, status, error };
  };
  const dir = join(FIXES(), id, String(f.attempts), "after");
  const source = existsSync(join(dir, f.file)) ? readFileSync(join(dir, f.file), "utf8") : "";
  if (createHash("sha256").update(source).digest("hex") !== f.code_hash) return refuse(409, "The patch on disk is not the one that passed the checks.");
  const imageNow = async () => (JSON.parse(await kubectl(["get", `deployment/${f.service}`, "-n", NAMESPACE(), "-o", "json"])) as K8sDeployment).spec.template.spec.containers[0].image;
  let previous: string;
  try {
    previous = await imageNow();
  } catch (e) {
    return refuse(502, `Could not read ${f.service} from the cluster: ${(e as Error).message.slice(0, 200)}`);
  }
  if (previous !== target().base && previous !== f.bad_image) return refuse(409, `${f.service} now runs ${previous}, a different release. This patch was not written for it.`);

  await save(f, `${by} approved the patch. Building ${f.image}.`);
  await appendAudit({ investigation_id: id, actor: by, kind: "action", decision: "approve", detail: `Approved Gemini's patch ${f.code_hash.slice(0, 12)} for ${f.service}` });
  void deploy(f, dir, by, errorRate, imageNow, previous).catch(async (e) => {
    f.state = "not_healthy";
    f.error = ((e as { stderr?: string }).stderr || (e as Error).message).slice(0, 400);
    await save(f, `Shipping failed: ${f.error}`);
    await appendAudit({ investigation_id: id, actor: "kaval", kind: "action", decision: "apply_refused", detail: `Shipping ${f.image} failed: ${f.error}` });
  });
  return { ok: true, fix: f };
}

async function deploy(f: CodeFix, dir: string, by: string, errorRate: (service: string) => Promise<number | null>, imageNow: () => Promise<string>, previous: string) {
  const tag = f.image!.split(":")[1];
  await run(process.execPath, [resolve("deploy/release.mjs"), target().id, "build", dir, tag], { timeout: 180000 });
  if ((await imageNow()) !== previous) throw new Error(`${f.service} was changed while the fix was being built. Nothing was shipped.`);
  const args = ["set", "image", `deployment/${f.service}`, `${f.service}=${f.image}`, "-n", NAMESPACE()];
  await kubectl([...args, "--dry-run=server"], 20000);
  expectKavalChange(f.service);
  await kubectl(args, 20000);
  await kubectl(["rollout", "status", `deployment/${f.service}`, "-n", NAMESPACE(), "--timeout=60s"], 70000);
  f.state = "checking";
  await save(f, `Shipped: kubectl ${args.join(" ")}. Watching ${f.service} for ${patchWatchMs() / 1000} s of normal traffic.`);
  await appendAudit({ investigation_id: f.incident_id, actor: "kaval", kind: "action", decision: "approve", detail: `Shipped ${f.image} after approval by ${by}` });
  const started = Date.now();
  let normalSince = 0;
  while (Date.now() - started < giveUpMs()) {
    await new Promise((r) => setTimeout(r, tickMs()));
    const v = await errorRate(f.service).catch(() => null);
    if (v !== null && v <= 0.05) normalSince ||= Date.now();
    else normalSince = 0;
    if (normalSince && Date.now() - normalSince >= patchWatchMs()) {
      f.state = "live";
      await save(f, `The fixed release is live and ${f.service} stayed normal for ${patchWatchMs() / 1000} s.`);
      return;
    }
  }
  f.state = "not_healthy";
  f.error = `${f.service} did not stay normal for ${patchWatchMs() / 1000} s. To go back: kubectl set image deployment/${f.service} ${f.service}=${target().base} -n ${NAMESPACE()}`;
  await save(f, f.error);
}
