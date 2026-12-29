// Runs the services, with storage in memory, as plain processes: node --test deploy/nightshift/server.test.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const token = "test-token-".padEnd(40, "x");
const N = { boxoffice: 4490, seats: 4491, booking: 4492, payment: 4493, tickets: 4494 };
const at = (name, path = "") => `http://127.0.0.1:${N[name]}${path}`;
const running = {};
const temp = mkdtempSync(join(tmpdir(), "nightshift-test-"));

async function start(role, env = {}, dir = here) {
  running[role]?.kill("SIGKILL");
  running[role] = spawn(process.execPath, [join(dir, "server.mjs")], {
    env: { ...process.env, ROLE: role, PORT: String(N[role]), SHOP_TOKEN: token, DB_HOST: "", SITE_DIR: "lab/ticketing/site", ...env },
    stdio: "ignore",
  });
  for (let i = 0; i < 200; i++) {
    if (await fetch(at(role, "/health")).then((r) => r.ok, () => false)) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw Error(role + " did not start");
}
const post = async (path, data, name = "boxoffice") => {
  const r = await fetch(at(name, path), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) });
  return { status: r.status, body: await r.json() };
};
const seats = async () => (await fetch(at("boxoffice", "/api/seats"))).json();
const errors = async (name) => Number((await (await fetch(at(name, "/metrics"))).text()).match(/STATUS_CODE_ERROR"} (\d+)/)[1]);
const booking = (payment = "/v1/charge") => start("booking", { SEATS_URL: at("seats"), PAYMENT_URL: at("payment", payment), TICKETS_URL: at("tickets", "/v1/issue") });

before(() => Promise.all([start("seats"), start("payment"), start("tickets"), booking(), start("boxoffice", { SEATS_URL: at("seats"), BOOKING_URL: at("booking", "/v1/confirm") })]));
after(() => {
  for (const p of Object.values(running)) p.kill("SIGKILL");
  rmSync(temp, { recursive: true, force: true });
});

test("a customer holds a seat, buys it once, and nobody else can take it", async () => {
  const key = randomUUID();
  const { body: hold } = await post("/api/hold", { key, seat: "C7" });
  assert.equal(hold.seconds, 300);
  assert.deepEqual((await seats()).held, ["C7"]);
  assert.equal((await post("/api/hold", { key: randomUUID(), seat: "C7" })).status, 409);
  assert.equal((await post("/api/confirm", { key: randomUUID(), hold: hold.hold })).status, 410);
  const first = await post("/api/confirm", { key, hold: hold.hold });
  assert.equal(first.body.outcome, "confirmed");
  assert.match(first.body.ticket, /^NS-/);
  assert.equal((await post("/api/confirm", { key, hold: hold.hold })).body.ticket, first.body.ticket);
  assert.deepEqual((await seats()).taken, ["C7"]);
  assert.equal(await errors("boxoffice"), 0, "refusals meant for a customer are not faults");
});

test("rehearsal customers never take a real seat", async () => {
  const before = await seats();
  const key = randomUUID();
  const { body: hold } = await post("/api/hold", { key, seat: "D4", rehearsal: true });
  assert.equal((await post("/api/confirm", { key, hold: hold.hold })).body.outcome, "confirmed");
  const { held, taken } = await seats();
  assert.deepEqual([held, taken], [before.held, before.taken]);
});

test("a customer can give a seat back, and private services refuse strangers", async () => {
  const key = randomUUID();
  const { body: hold } = await post("/api/hold", { key, seat: "D9" });
  assert.equal((await post("/api/relinquish", { key: randomUUID(), hold: hold.hold })).status, 403);
  assert.equal((await post("/api/relinquish", { key, hold: hold.hold })).status, 200);
  assert.ok(!(await seats()).held.includes("D9"));
  for (const name of ["seats", "booking", "payment", "tickets"]) assert.equal((await post("/v1/map", {}, name)).status, 403);
});

test("a wrong payment address fails the booking, and the same hold works after the fix", async () => {
  const key = randomUUID();
  const { body: hold } = await post("/api/hold", { key, seat: "D5" });
  await booking("/v2/charge");
  const bad = await post("/api/confirm", { key, hold: hold.hold });
  assert.equal(bad.status, 502);
  assert.match(bad.body.error, /Reference REQ-/);
  await booking();
  assert.equal((await post("/api/confirm", { key, hold: hold.hold })).body.outcome, "confirmed");
});

test("the front-row release ends holds at once, and that counts as our fault", async () => {
  for (const f of ["server.mjs", "service.mjs", "store.mjs"]) cpSync(join(here, f), join(temp, f));
  cpSync(join(here, "releases/frontrow/holds.mjs"), join(temp, "holds.mjs"));
  await start("seats", {}, temp);
  const count = [await errors("boxoffice"), await errors("booking")];
  const key = randomUUID();
  const { body: hold } = await post("/api/hold", { key, seat: "A1" });
  assert.equal(hold.seconds, 0.6);
  await new Promise((r) => setTimeout(r, 700));
  const lost = await post("/api/confirm", { key, hold: hold.hold });
  assert.equal(lost.body.outcome, "expired");
  assert.equal(lost.body.seat, "A1");
  assert.match(lost.body.ref, /^REQ-/);
  assert.equal(await errors("seats"), 1);
  assert.deepEqual([await errors("boxoffice"), await errors("booking")], [count[0] + 1, count[1] + 1]);
});
