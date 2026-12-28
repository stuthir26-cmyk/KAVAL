// Runs the services, with storage in memory, as plain processes: node --test deploy/atlas/server.test.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { after, before, test } from "node:test";

const token = "test-token-".padEnd(40, "x");
const at = (n) => "http://127.0.0.1:" + (4390 + n);
const running = {};
async function start(role, n, env = {}) {
  running[role]?.kill("SIGKILL");
  running[role] = spawn(process.execPath, [new URL("server.mjs", import.meta.url).pathname], {
    env: { ...process.env, ROLE: role, PORT: String(4390 + n), ATLAS_TOKEN: token, SITE_DIR: "lab/site", ...env },
    stdio: "ignore",
  });
  for (let i = 0; i < 100; i++) {
    if (await fetch(at(n) + "/health").then((r) => r.ok, () => false)) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw Error(role + " did not start");
}
const post = async (url, data, headers = {}) => {
  const r = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(data),
  });
  return { status: r.status, body: await r.json() };
};
const N = Object.fromEntries(
  ["storefront", "checkout", "payment", "policy", "quote", "pricing", "risk", "customer", "fraud", "documents", "claims", "notification"].map(
    (name, i) => [name, i],
  ),
);
const url = (name, path = "") => at(N[name]) + path;
const checkout = (path) =>
  start("checkout", N.checkout, {
    POLICY_URL: url("policy"),
    CUSTOMER_URL: url("customer", "/v1/profile"),
    QUOTE_URL: url("quote"),
    PAYMENT_URL: url("payment", path),
    NOTIFICATION_URL: url("notification", "/v1/send"),
  });

before(() =>
  Promise.all([
    ...["risk", "customer", "fraud", "documents", "notification"].map((name) => start(name, N[name])),
    start("pricing", N.pricing, { RISK_URL: url("risk", "/v1/score") }),
    start("quote", N.quote, { PRICING_URL: url("pricing") }),
    start("payment", N.payment, { FRAUD_URL: url("fraud", "/v1/check") }),
    start("policy", N.policy, { DOCUMENTS_URL: url("documents", "/v1/render") }),
    start("claims", N.claims, { POLICY_URL: url("policy"), NOTIFICATION_URL: url("notification", "/v1/send") }),
    checkout("/v1/authorize"),
    start("storefront", N.storefront, {
      PRICING_URL: url("pricing"),
      QUOTE_URL: url("quote"),
      CHECKOUT_URL: url("checkout", "/checkout"),
      CLAIMS_URL: url("claims", "/v1/claims"),
      POLICY_URL: url("policy"),
    }),
  ]),
);
after(() => Object.values(running).forEach((p) => p.kill("SIGKILL")));

test("a wrong payment address fails the purchase, and the same quote works after the fix", async () => {
  const { body: quote } = await post(at(0) + "/quotes", { plan: "Explorer" });
  await checkout("/v2/authorize");
  const bad = await post(at(0) + "/purchase", { quote: quote.id });
  assert.equal(bad.status, 502);
  assert.match(bad.body.ref, /^REQ-/);
  assert.equal(bad.body.policy, null);

  const errors = async (n) =>
    Number((await (await fetch(at(n) + "/metrics")).text()).match(/STATUS_CODE_ERROR"} (\d+)/)[1]);
  assert.equal(await errors(1), 1, "checkout reports the error");
  assert.equal(await errors(2), 0, "payment is healthy: it was asked for a route it never had");

  await checkout("/v1/authorize");
  const good = await post(at(0) + "/purchase", { quote: quote.id });
  assert.equal(good.status, 200);
  assert.match(good.body.policy, /^AT-/);
  const again = await post(at(0) + "/purchase", { quote: quote.id });
  assert.equal(again.body.policy, good.body.policy, "paying twice gives the same policy");
  const reload = await post(at(0) + "/quote", { quote: quote.id });
  assert.equal(reload.body.policy, good.body.policy);

  const claim = await post(at(0) + "/claims", { policy: good.body.policy, reason: "Lost bag" });
  assert.match(claim.body.claim, /^CL-/);
  assert.equal((await post(at(0) + "/claims", { policy: "AT-NONE", reason: "x" })).status, 404);
});

test("payment, policy and checkout refuse callers without the token", async () => {
  for (const target of [url("checkout", "/checkout"), url("payment", "/v1/authorize"), url("policy", "/v1/issue"), url("claims", "/v1/claims")])
    assert.equal((await post(target, {})).status, 403);
});

test("the storefront serves the page and rejects an unknown plan", async () => {
  assert.equal((await fetch(at(0) + "/")).status, 200);
  assert.match((await fetch(at(0) + "/metrics")).headers.get("content-type"), /^text\/plain; version=0\.0\.4/);
  assert.equal((await post(at(0) + "/quotes", { plan: "toString" })).status, 400);
});

test("a purchase still succeeds when notification is down", async () => {
  running.notification.kill("SIGKILL");
  const { body: quote } = await post(at(0) + "/quotes", { plan: "Essential" });
  assert.equal((await post(at(0) + "/purchase", { quote: quote.id })).status, 200);
});
