import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import type { NightView } from "../lab/ticketing/monitor";
import { diagnosed, minimum, verified } from "../lab/ticketing/contract";
import { validEdit, runChecks } from "../lab/ticketing/validation";
import { accepts } from "../lab/ticketing/release/guard.mjs";
import { sample } from "../lab/ticketing/correction";
async function test() {
  const token = randomBytes(32).toString("hex"),
    dir = mkdtempSync(join(tmpdir(), "night-"));
  const port = 43000 + Math.floor(Math.random() * 7000);
  const url = "http://127.0.0.1:" + (port + 3),
    monitor = "http://127.0.0.1:" + (port + 4);
  const children = ["server/index", "monitor"].map((n) =>
    spawn(process.execPath, ["--import", "tsx", "lab/ticketing/" + n + ".ts"], {
      env: {
        ...process.env,
        KAVAL_LAB_DIR: dir,
        KAVAL_LAB_PORT: String(port),
        KAVAL_LAB_TOKEN: token,
        GEMINI_API_KEY: "",
      },
      stdio: "inherit",
      windowsHide: true,
    }),
  );
  async function post(path: string, body: object, auth = false) {
    const r = await fetch(path, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(auth ? { authorization: "Bearer " + token } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
    const value = await r.json();
    if (!r.ok) throw Error(value.error);
    return value;
  }
  const cmd = (
    op: string,
    v?: NightView,
    input?: unknown,
    role = "approver",
  ): Promise<NightView> =>
    post(
      monitor + "/",
      {
        op,
        actor: "Evaluator",
        role,
        run: v?.state.run,
        version: v?.state.active.version,
        input,
      },
      true,
    );
  try {
    for (let n = 0; n < 60; n++) {
      try {
        await cmd("view");
        break;
      } catch (e) {
        if (n === 59) throw e;
        await wait(220);
      }
    }
    const start = await cmd("view");
    assert.equal((await fetch(url + "/internal")).status, 403);
    await assert.rejects(cmd("pair", start, null, "viewer"), /Approver/);
    const ready = await cmd("pair", start);
    const run = ready.state.run;
    const hold = (key: string, seat = "B12") =>
      post(url + "/api/hold", { run, key, seat });
    const confirm = (key: string, hold: string) =>
      post(url + "/api/confirm", { run, key, hold });
    const buyer = randomUUID(),
      a = randomUUID(),
      b = randomUUID(),
      other = randomUUID();
    const healthy = await hold(buyer, "C3");
    assert.ok((await confirm(buyer, healthy.hold)).ticket);
    const boxOffice = await fetch(url + "/");
    assert.equal(boxOffice.status, 200);
    assert.match(
      boxOffice.headers.get("content-security-policy") ?? "",
      /frame-ancestors 'none'/,
    );
    assert.equal((await fetch(url + "/embed")).status, 404);
    const blockedBefore = await cmd("publish", ready, { seconds: 1 });
    assert.ok(blockedBefore.state.blocked);
    assert.equal(
      blockedBefore.state.active.version,
      ready.state.active.version,
    );
    for (const test of runChecks(
      { ...ready.state.active, ...sample },
      accepts,
      { original: 3, alternate: 13, elapsed: 4100, label: sample.label },
    ))
      assert.ok(test.pass, test.name);
    await assert.rejects(
      cmd("rehearse", ready, { seconds: 1 }, "viewer"),
      /Approver/,
    );
    await assert.rejects(
      cmd("rehearse", ready, { seconds: 30 }),
      /rehearsal fault/,
    );
    const cancel = (key: string, hold: string) =>
      post(url + "/api/relinquish", { run, key, hold });
    await assert.rejects(cancel(buyer, healthy.hold), /already/);
    const prior = await hold(a, "B1");
    await assert.rejects(cancel(b, prior.hold), /session/);
    await cancel(a, prior.hold);
    await assert.rejects(confirm(a, prior.hold), /session/);
    const bad = await cmd("rehearse", ready, { seconds: 1 });
    const first = await hold(a);
    assert.equal(first.booking, prior.booking);
    await assert.rejects(hold(b), /unavailable/);
    await assert.rejects(confirm(b, first.hold), /session/);
    const second = await hold(b, "B11");
    await wait(1050);
    const error = await confirm(a, first.hold);
    assert.equal(error.outcome, "expired");
    assert.equal((await confirm(a, first.hold)).ref, error.ref);
    await confirm(b, second.hold);
    await wait(1200);
    const detection = JSON.parse(
      readFileSync(join(dir, "detected-" + run + ".json"), "utf8"),
    );
    assert.ok(
      detection.action.includes(first.version),
      "Detection must run with the dashboard closed.",
    );
    const failing = await cmd("view");
    assert.ok(failing.replay?.verified);
    assert.equal(failing.replay.before.outcome, "expired");
    assert.equal(failing.replay.restored.outcome, "confirmed");
    assert.equal(failing.replay.delay, error.at - error.created);
    const p = failing.proposal!;
    assert.equal(failing.first?.ref, error.ref);
    assert.equal(p.from, 1);
    assert.equal(
      diagnosed({
        ...failing.state,
        attempts: [{ ...error, at: error.created + 301000 }],
      }),
      undefined,
    );
    await assert.rejects(cmd("restore", bad, p), /Monitoring/);
    await assert.rejects(cmd("grant", bad, { ...p, to: 600 }), /match/);
    await cmd("grant", bad, p);
    await assert.rejects(cmd("restore", bad, p, "viewer"), /Approver/);
    const restored = await cmd("restore", bad, p);
    assert.equal(restored.state.active.label, bad.state.active.label);
    assert.equal(restored.state.active.seconds, 300);
    await assert.rejects(cmd("restore", bad, p), /Stale/);
    await assert.rejects(cmd("prepare", restored, { alternate: 7 }), /Verify/);
    console.log(
      "PASS · monitoring, contention, expiry, scoped grant, stale and denied repairs",
    );
    const rival = await hold(other);
    const proof = await cmd("verify", restored);
    assert.ok(proof.verified);
    assert.equal(proof.outcomes.length, 2);
    assert.ok(proof.outcomes.every((r) => r.status === "Pending"));
    assert.equal(
      verified({
        ...proof.state,
        verification: { ...proof.state.verification!, version: "old" },
      }),
      false,
    );
    assert.equal(
      validEdit({ seconds: 300, condition: "seconds > 0" }, 300),
      false,
    );
    await assert.rejects(cmd("prepare", proof, { alternate: 1 }), /different/);
    const proposed = await cmd("prepare", proof, { alternate: 7 });
    const review = proposed.review!;
    assert.ok(review.ready);
    assert.equal(review.origin, "Local rule · Gemini not configured");
    assert.equal(review.diff.match(/diff --git/g)?.length, 2);
    assert.ok(review.green.every((c) => c.pass));
    assert.equal(review.red[0].pass, false);
    await assert.rejects(
      cmd("release", proof, { ...review, head: "fake" }),
      /changed/,
    );
    const target = join(
      dir,
      "ticket-reviews",
      run,
      review.head,
      "after",
      "guard.mjs",
    );
    const bytes = readFileSync(target);
    writeFileSync(target, "// unapproved change");
    await assert.rejects(
      cmd("release", proof, { head: review.head, at: review.at }),
      /changed/,
    );
    writeFileSync(target, bytes);
    const sold = await confirm(other, rival.hold);
    assert.ok(sold.ticket);
    await assert.rejects(hold(a), /unavailable/);
    const retry = await hold(b, "B11");
    assert.equal(retry.booking, second.booking);
    const results = await Promise.all([
      confirm(b, retry.hold),
      confirm(b, retry.hold),
    ]);
    assert.equal(results[0].ticket, results[1].ticket);
    assert.deepEqual(
      (await cmd("view")).outcomes.map((a) => a.status),
      ["Pending", "Recovered"],
    );
    const alternative = await hold(a, "D5");
    await confirm(a, alternative.hold);
    assert.deepEqual(
      (await cmd("view")).outcomes.map((a) => a.status),
      ["Rebooked", "Recovered"],
    );
    console.log(
      "PASS · isolated probe, original IDs, alternative seat, idempotent receipt and tamper rejection",
    );
    const deployed = await cmd("release", proof, {
      head: review.head,
      at: review.at,
    });
    assert.equal(deployed.state.active.version, review.head);
    await assert.rejects(cmd("rehearse", deployed, { seconds: 3 }), /baseline/);
    const blocked = await cmd("publish", deployed, { seconds: 13 });
    assert.ok(blocked.state.blocked);
    assert.equal(blocked.state.active.version, review.head);
    const safe = await cmd("publish", blocked, { seconds: minimum });
    assert.equal(safe.state.active.seconds, minimum);
    const fresh = randomUUID();
    assert.ok((await confirm(fresh, (await hold(fresh, "E1")).hold)).ticket);
    const reset = await cmd("reset", safe);
    assert.equal(reset.history[0].run, run);
    assert.equal(reset.state.attempts.length, 0);
    assert.equal(reset.state.paired, false);
    assert.equal(
      (await (await fetch(url + "/api/seats")).json()).taken.length,
      0,
    );
    console.log(
      "PASS · reviewed release, new unsafe value blocked, valid boundary, new purchase and isolated reset",
    );
  } finally {
    children.forEach((c) => c.kill());
  }
}
test().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
