// One front door, separate companies: npm run test:companies
// Runs the real sign-in and session code of two companies behind the gateway.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { gateway, doorForCode, type Door } from "../deploy/gateway";

// Child mode: a stand-in Kaval for one company, using the app's own sign-in routes.
async function child() {
  const { POST } = await import("../src/app/api/auth/login/route");
  const { signedIn } = await import("../src/lib/live/http");
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const r = new Request("http://kaval" + req.url, { method: req.method, headers: req.headers as Record<string, string>, body: req.method === "POST" ? Buffer.concat(chunks) : undefined });
    let out: Response;
    if (req.url === "/api/auth/login") out = await POST(r);
    else {
      const s = signedIn(r);
      out = "error" in s ? s.error : Response.json({ company: process.env.KAVAL_COMPANY, name: s.person.name });
    }
    res.writeHead(out.status, Object.fromEntries(out.headers));
    res.end(await out.text());
  });
  server.listen(0, "127.0.0.1", () => process.send!((server.address() as AddressInfo).port));
}

async function main() {
  const kids: ReturnType<typeof spawn>[] = [];
  const start = (id: string, codes: string) =>
    new Promise<Door>((done, fail) => {
      const env = { ...process.env, KAVAL_COMPANY: id, KAVAL_ACCESS_CODES: codes, KAVAL_SECRET: id.padEnd(40, "x"), KAVAL_USERS: "", KAVAL_LIVE: "true" };
      const k = spawn(process.execPath, ["--import", "tsx", "scripts/test-companies.ts", "child"], { env, stdio: ["ignore", "inherit", "inherit", "ipc"] });
      kids.push(k);
      k.once("message", (port) => done({ id, port: Number(port), codes }));
      k.once("exit", () => fail(new Error(id + " did not start")));
    });
  const doors = await Promise.all([
    start("atlas", "Operator:approver:atlas-code-1,Observer:viewer:atlas-code-2"),
    start("nightshift", "Operator:approver:night-code-1,Observer:viewer:night-code-2"),
  ]);
  const front = gateway(doors).listen(0, "127.0.0.1");
  await new Promise((r) => front.once("listening", r));
  const base = `http://127.0.0.1:${(front.address() as AddressInfo).port}`;
  const login = async (code: string) => {
    const r = await fetch(base + "/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) });
    return { status: r.status, cookie: r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ") };
  };
  const see = async (cookie: string) => {
    const r = await fetch(base + "/api/live/incidents", { headers: { cookie } });
    return r.ok ? ((await r.json()) as { company: string }).company : r.status;
  };
  try {
    const atlas = await login("atlas-code-1");
    const night = await login("night-code-1");
    assert.equal(await see(atlas.cookie), "atlas");
    assert.equal(await see(night.cookie), "nightshift");
    console.log("PASS  Each access code opens its own company");

    // Both companies have an approver called Operator, so only the signature keeps them apart.
    assert.equal(await see(atlas.cookie.replace("kaval_company=atlas", "kaval_company=nightshift")), 401);
    assert.equal(await see(night.cookie.replace("kaval_company=nightshift", "kaval_company=atlas")), 401);
    assert.equal(await see(night.cookie.replace("kaval_company=nightshift", "kaval_company=other")), 401);
    assert.equal(await see(""), 401);
    console.log("PASS  Changing the company cookie does not open another company");

    assert.equal(doorForCode(doors, "Operator"), undefined);
    assert.equal(doorForCode(doors, ""), undefined);
    const wrong = await login("not-a-code");
    assert.equal(wrong.status, 401);
    assert.equal(wrong.cookie, "");
    for (let i = 0; i < 4; i++) await login("guess-" + i);
    assert.equal((await login("guess-again")).status, 429);
    assert.equal((await login("night-code-2")).status, 200);
    console.log("PASS  Wrong codes are refused and slowed down, without locking out the other company");
  } finally {
    front.close();
    for (const k of kids) k.removeAllListeners("exit").kill();
  }
}

void (process.argv[2] === "child" ? child() : main().catch((e) => {
  console.error("FAIL ", e);
  process.exit(1);
}));
