import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import type { LabView } from "../lab/monitor";

async function test() {
  const token = randomBytes(32).toString("hex");
  const tmp = mkdtempSync(join(tmpdir(), "kaval-lab-"));
  const port = 30000 + Math.floor(Math.random() * 10000);
  const env = {
    ...process.env,
    KAVAL_LAB_PORT: String(port),
    KAVAL_LAB_DIR: tmp,
    KAVAL_LAB_TOKEN: token,
    GEMINI_API_KEY: "",
    KAVAL_RECORDED_DRILL: "false",
  };
  const children = ["payments", "insurer", "monitor"].map((n) =>
    spawn(process.execPath, ["--import", "tsx", "lab/" + n + ".ts"], {
      env,
      stdio: "inherit",
      windowsHide: true,
    }),
  );
  const url = "http://127.0.0.1:";
  const headers = {
    "content-type": "application/json",
    authorization: "Bearer " + token,
  };
  async function command<T = LabView>(
    op: string,
    s?: LabView,
    input?: unknown,
    role = "approver",
  ) {
    const response = await fetch(url + (port + 2), {
      method: "POST",
      headers,
      body: JSON.stringify({
        op,
        actor: "Test",
        role,
        input,
        run: s?.site?.run,
        version: s?.site?.active.version,
      }),
    });
    const body = await response.json();
    if (!response.ok) throw Error(body.error);
    return body as T;
  }
  async function until(check: (v: LabView) => boolean, ms = 18000) {
    const start = Date.now();
    let err;
    do {
      await wait(350);
      try {
        const v = await command("view");
        if (check(v)) return v;
        err = v.fault;
      } catch (e) {
        err = e;
      }
    } while (Date.now() - start < ms);
    throw Error("Observation timed out. " + String(err));
  }
  const purchase = async (quote: string) => {
    const r = await fetch(url + port + "/purchase", {
      headers,
      method: "POST",
      body: JSON.stringify({ quote }),
    });
    return r.json();
  };
  const quote = async () => {
    const r = await fetch(url + port + "/quotes", {
      headers,
      method: "POST",
      body: JSON.stringify({ plan: "Explorer" }),
    });
    return (await r.json()).id;
  };
  try {
    const s = await until((v) => v.ready && v.baseline === 24, 50000);
    assert.equal(s.ticket, undefined);
    assert.equal((await fetch(url + port + "/internal/state")).status, 403);
    const q = await quote();
    assert.ok((await purchase(await quote())).policy);
    await assert.rejects(command("publish", s, "both", "viewer"), /Approver/);
    const release = await command("publish", s, "both");
    const failed = await purchase(q);
    const otherQuote = await quote();
    assert.ok(!(await purchase(otherQuote)).policy);
    assert.ok(!failed.policy && failed.ref);
    const v = await until((v) => !!v.ticket?.diagnosis);
    assert.deepEqual(v.ticket!.diagnosis!.roots, ["checkout", "issuance"]);
    assert.equal(v.ticket?.latest, "storefront");
    assert.equal(
      (await command("lookup", v, failed.ref)).ticket?.id,
      v.ticket?.id,
    );
    await assert.rejects(command("attach", v, "missing"));
    await command("attach", v, failed.ref);
    assert.deepEqual((await command("attach", v, failed.ref)).ticket?.linked, [
      failed.ref,
    ]);
    assert.equal((await command("assign", v, "Team")).ticket?.owner, "Team");
    const trial = await command<{ trial: string; roots?: string[] }>(
      "begin",
      v,
      "unassisted",
    );
    assert.equal(trial.roots, undefined);
    const answer = (guess: string) =>
      command<{ correct: boolean; wrong: string[]; retry?: boolean }>(
        "answer",
        v,
        { trial: trial.trial, guess },
      );
    assert.ok((await answer("storefront")).retry);
    assert.deepEqual((await answer("checkout, issuance")).wrong, [
      "storefront",
    ]);
    await assert.rejects(answer("checkout, issuance"));
    const assisted = await command<{ trial: string; roots: string[] }>(
      "begin",
      v,
      "assisted",
    );
    assert.deepEqual(assisted.roots, v.ticket!.diagnosis!.roots);
    await command("answer", v, { trial: assisted.trial, guess: "Pass" });
    assert.equal((await command("view")).trials[1].correct, false);
    console.log(
      "PASS · checkout failed, both independent faults identified, later decoy ignored",
    );
    await command("block", v);
    await assert.rejects(command("restore", v));
    assert.equal((await purchase(q)).policy, null);
    const repeated = await until((r) => r.impact?.failed === 3);
    assert.equal(repeated.impact?.risk, 2398);
    assert.equal(repeated.impact?.quotes, 2);
    await command("reopen", v);
    await assert.rejects(command("restore", v, undefined, "viewer"));
    const attempts = await Promise.allSettled([
      command("restore", v),
      command("restore", v),
    ]);
    assert.equal(attempts.filter((a) => a.status === "fulfilled").length, 1);
    await assert.rejects(command("restore", release));
    const recovered = await until((r) => r.ready);
    assert.equal(recovered.ticket?.verified, undefined);
    assert.ok((await purchase(await quote())).policy);
    await until(
      (r) =>
        !!r.site?.attempts.some((a) => a.policy && a.at > r.ticket!.applied!),
    );
    assert.equal((await command("view")).ticket?.verified, undefined);
    assert.ok((await purchase(otherQuote)).policy);
    const partial = await until((r) => r.impact?.recovered === 1);
    assert.equal(partial.ticket?.verified, undefined);
    assert.equal(partial.impact?.quotes, 2);
    const policy = (await purchase(q)).policy;
    assert.ok(policy);
    assert.equal((await purchase(q)).policy, policy);
    const ok = await until((r) => !!r.ticket?.verified);
    assert.equal(ok.impact!.risk, 0);
    assert.equal(ok.impact!.recovered, 2);
    assert.equal(ok.ticket?.receipt, policy);
    assert.ok(ok.ticket?.health?.before);
    assert.equal(ok.ticket?.health?.after, 0);
    console.log(
      "PASS · block, permissions, concurrency, stale revision, retry, verification, single receipt",
    );
    const reviewed = await command("prepare", ok);
    const p = reviewed.site!.proof!;
    assert.ok(p.ready, JSON.stringify(p));
    assert.equal(p.red.code, 1);
    assert.equal(p.green.code, 0);
    await assert.rejects(command("activate", reviewed, "unreviewed"));
    const repo = join(tmp, "releases", reviewed.site!.run);
    const file = join(repo, "validate.mjs");
    const trusted = readFileSync(file);
    writeFileSync(file, "// unexpected edit");
    await assert.rejects(
      command("activate", reviewed, p.green.revision),
      /source has changed/,
    );
    writeFileSync(file, trusted);
    const built = await command("activate", reviewed, p.green.revision);
    await assert.rejects(command("publish", built, "policy"), /404/);
    assert.equal(
      (await command("view")).site?.active.version,
      built.site?.active.version,
    );
    const guarded = await command("challenge", built);
    assert.ok(guarded.site!.blocked);
    assert.equal(guarded.site?.active.version, p.green.revision);
    const fresh = (await purchase(await quote())).policy;
    assert.ok(fresh);
    await until((r) => !!r.ticket?.report?.includes(fresh));
    const next = await command("reset", guarded);
    assert.notEqual(next.site?.run, ok.site?.run);
    assert.equal(next.history.length, 1);
    const archive = await command("lookup", next, failed.ref);
    assert.equal(archive.active, false);
    assert.ok(archive.ticket?.report?.includes(policy));
    await assert.rejects(command("comment", archive, "rewrite"));
    console.log(
      "PASS · clean source tests, reviewed release, recurrence blocked, fresh policy and history",
    );
    const live = await until((r) => r.baseline === 24, 45000);
    const blind = await command("publish", live, "blind");
    const q2 = await quote();
    const problem = await purchase(q2);
    const found = await until((r) => !!r.ticket?.diagnosis);
    assert.ok(found.ticket?.diagnosis?.confirmed);
    const observed = found.site!.attempts.find((a) => a.ref === problem.ref)!;
    assert.deepEqual(found.ticket.diagnosis.roots, [
      observed.result.checkout === 404 ? "checkout" : "issuance",
    ]);
    assert.equal(found.ticket.latest, "storefront");
    assert.notEqual(blind.site?.run, s.site?.run);
    await command("restore", found);
    assert.ok((await purchase(q2)).policy);
    await until((r) => !!r.ticket?.verified);
    console.log(
      "PASS · single blind drill, support lookup, deduplication, trial scoring and archived read-only evidence",
    );
  } finally {
    children.forEach((p) => p.kill());
  }
}
test().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
