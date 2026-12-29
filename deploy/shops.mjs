// The shops laptop: npm run shops
//
// Opens both shops with their Prometheus and Jaeger on this laptop, and lets the Kaval laptop
// watch and repair them over one private port (link.mjs). First time: npm run shops:up

import { execFile, execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { networkInterfaces, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { newKey, serveLink } from "./link.mjs";

const run = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
const companies = JSON.parse(readFileSync(join(here, "companies.json"), "utf8"));
const PORT = Number(process.env.KAVAL_LINK_PORT || 4400);
const home = join(here, "../.kaval");
const contextOf = (id) => process.env.KAVAL_CONTEXT || companies[id].context;

// Kept, so the Kaval laptop can reconnect after a restart. Delete the file to lock it out.
const keyFile = join(home, "link.key");
if (!existsSync(keyFile)) {
  mkdirSync(home, { recursive: true });
  writeFileSync(keyFile, newKey(), { mode: 0o600 });
}
const key = readFileSync(keyFile, "utf8").trim();

const children = new Set();
let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const c of children) c.kill();
  process.exit(code);
}
process.on("SIGINT", () => stop());
process.on("SIGTERM", () => stop());

/** A tunnel ends whenever its pod is replaced, so open it again. */
function tunnel(id, service, map) {
  const c = spawn("kubectl", ["--context", contextOf(id), "port-forward", "-n", companies[id].namespace, `svc/${service}`, map], { stdio: "ignore" });
  children.add(c);
  c.on("exit", () => {
    children.delete(c);
    if (!stopping) setTimeout(() => tunnel(id, service, map), 2000);
  });
}

const targets = new Map();
const clusters = {};
for (const [id, { namespace, ports, shop }] of Object.entries(companies)) {
  let cluster;
  try {
    execFileSync("kubectl", ["--context", contextOf(id), "get", "deployment", shop, "-n", namespace], { stdio: "pipe" });
    ({ cluster } = JSON.parse(execFileSync("kubectl", ["--context", contextOf(id), "config", "view", "--raw", "--minify", "-o", "json"], { encoding: "utf8" })).clusters[0]);
  } catch (e) {
    console.error(`${companies[id].name} is not on the cluster. Is Docker running? If this is the first time: npm run shops:up\n${String(e.stderr ?? e.message).trim()}`);
    stop(1);
  }
  const api = new URL(cluster.server);
  clusters[id] = { ca: cluster["certificate-authority-data"], name: api.hostname };
  targets.set(`${id}/cluster`, { host: api.hostname, port: Number(api.port || 443) });
  for (const [name, service, inside] of [["prometheus", "prometheus", 9090], ["jaeger", "jaeger", 16686], ["shop", shop, 8080]]) {
    tunnel(id, service, `${ports[name]}:${inside}`);
    targets.set(`${id}/${name}`, { host: "127.0.0.1", port: ports[name] });
  }
}

// ---- what the Kaval laptop may ask of this one

/** The restricted sign-in for each company. The admin sign-in never leaves this laptop. */
async function setup() {
  const out = {};
  for (const id of Object.keys(companies)) {
    const { stdout } = await run("kubectl", ["--context", contextOf(id), "create", "token", "kaval", "-n", companies[id].namespace, "--duration=24h"]);
    out[id] = { ...clusters[id], token: stdout.trim() };
  }
  return { time: Date.now(), companies: out };
}

/** The source of every release shipped here, so Kaval can read the code of a bad one. */
function releases() {
  return Object.keys(companies).flatMap((company) => {
    const store = join(home, company, "releases");
    const { file } = companies[company].patch;
    if (!existsSync(store)) return [];
    return readdirSync(store)
      .filter((tag) => existsSync(join(store, tag, file)) && existsSync(join(store, tag, "notes.txt")))
      .map((tag) => ({ company, tag, source: readFileSync(join(store, tag, file), "utf8"), notes: readFileSync(join(store, tag, "notes.txt"), "utf8") }));
  });
}

/** Builds a patch that passed Kaval's checks and an approver, and loads it on the cluster. Does not deploy it. */
async function build({ company, tag, source }) {
  if (!Object.hasOwn(companies, company ?? "") || typeof source !== "string") throw Error("Bad request");
  if (tag !== "fix-" + createHash("sha256").update(source).digest("hex").slice(0, 8)) throw Error("The patch does not match its name");
  const dir = mkdtempSync(join(tmpdir(), "kaval-patch-"));
  try {
    writeFileSync(join(dir, companies[company].patch.file), source);
    await run(process.execPath, [join(here, "release.mjs"), company, "build", dir, tag], { timeout: 160000 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.log(` Built ${companies[company].image}:${tag} for Kaval`);
  return { ok: true };
}

const control = http.createServer(async (req, res) => {
  const reply = (status, body) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
  try {
    const route = `${req.method} ${req.url}`;
    if (route === "GET /setup") {
      reply(200, await setup());
      console.log(" The Kaval laptop connected");
    } else if (route === "GET /releases") reply(200, releases());
    else if (route === "POST /build") {
      let body = "";
      for await (const chunk of req.setEncoding("utf8")) if ((body += chunk).length > 20000) throw Error("Too large");
      reply(200, await build(JSON.parse(body)));
    } else reply(404, { error: "Unknown request" });
  } catch (e) {
    reply(500, { error: String(e.stderr || e.message).trim().slice(0, 400) });
  }
});

serveLink(key, (target) => (target === "control" ? control : targets.get(target)))
  .on("error", (e) => {
    console.error(`Could not open port ${PORT}: ${e.message}`);
    stop(1);
  })
  .listen(PORT, "0.0.0.0", () => {
    for (const { name, ports } of Object.values(companies))
      console.log(`\n ${name}\n   Shop         http://127.0.0.1:${ports.shop}\n   Prometheus   http://127.0.0.1:${ports.prometheus}\n   Traces       http://127.0.0.1:${ports.jaeger}`);
    const lan = Object.entries(networkInterfaces()).flatMap(([name, list]) => list.filter((a) => a.family === "IPv4" && !a.internal).map((a) => ({ name, address: a.address })));
    console.log("\n On the Kaval laptop, on the same wifi, run (keep it private, it holds the key):\n");
    for (const { name, address } of lan) console.log(`   npm run kaval -- --join ${address}:${PORT}/${key}${lan.length > 1 ? `      (${name})` : ""}`);
    if (lan.length > 1) console.log("\n Use the line with your wifi's address. The others are Docker's or a VPN's.");
    console.log();
  });
