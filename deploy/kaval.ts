// Runs Kaval on this laptop, outside the cluster, for one or more companies on Kubernetes.
//
//   npm run build && npm run kaval              every company in companies.json
//   npm run kaval -- nightshift                 only that one
//   npm run kaval -- --join <code>              the shops run on another laptop (shops.mjs prints the code)
//   npm run kaval -- --join                     the same laptop as last time
//   npm run kaval -- --lan                      also open everything to other devices on this network
//   npm run kaval -- --share                    the same, but Prometheus and Jaeger stay private
//
// Everyone uses one address, and the access code decides which company they enter. Each company
// has its own Kaval process: its own data, sign-ins and restricted cluster account
// (kaval-access.yaml), its own private tunnels to Prometheus and Jaeger, and its own alerts.

import { loadEnvConfig } from "@next/env";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { join, resolve } from "node:path";
import companies from "./companies.json";
import { gateway, type Door } from "./gateway";
import { lanAddresses, openPort } from "./lan.mjs";
import { ask, forward, parseCode, type Link } from "./link.mjs";

type Id = keyof typeof companies;
const APP = Number(process.env.KAVAL_APP_PORT || 3290);
const HOME = resolve(process.env.KAVAL_HOME || ".kaval");
const lan = process.argv.includes("--lan");
const share = lan || process.argv.includes("--share");
const asked = process.argv.slice(2).filter((a) => a !== "--lan" && a !== "--share");
let joinCode: string | null = null;
const joinAt = asked.indexOf("--join");
if (joinAt >= 0) {
  const saved = join(HOME, "join.txt");
  const given = asked[joinAt + 1];
  asked.splice(joinAt, given ? 2 : 1);
  joinCode = given ?? (existsSync(saved) ? readFileSync(saved, "utf8") : "");
  if (!parseCode(joinCode)) {
    console.error("That is not a join code. On the shops laptop run: npm run shops   Then copy the whole line it prints.");
    process.exit(1);
  }
  mkdirSync(HOME, { recursive: true });
  writeFileSync(saved, joinCode, { mode: 0o600 });
}
const link = joinCode ? parseCode(joinCode) : null;
const unknown = asked.filter((id) => !Object.hasOwn(companies, id));
if (unknown.length) {
  console.error(`Unknown company: ${unknown.join(", ")}. Choose from ${Object.keys(companies).join(", ")}.`);
  process.exit(1);
}
const chosen = (asked.length ? asked : Object.keys(companies)) as Id[];
loadEnvConfig(process.cwd());

if (!existsSync(".next/BUILD_ID")) {
  console.error("Build Kaval first: npm run build");
  process.exit(1);
}

const SANDBOX = "node:22-alpine";
let dockerHere = false;

const hex = (n: number) => randomBytes(n).toString("hex");
const children = new Set<ChildProcess>();
let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const c of children) c.kill();
  process.exit(code);
}
process.on("SIGINT", () => stop());
process.on("SIGTERM", () => stop());

interface PromAlert {
  state: string;
  labels: Record<string, string>;
  annotations: Record<string, string>;
  activeAt: string;
}

/** What the shops laptop hands over for one company: a restricted sign-in, never the admin's. */
interface Remote {
  link: Link;
  ca: string;
  name: string;
  token: string;
}

async function startCompany(id: Id, remote?: Remote): Promise<Door> {
  const { name, namespace, ports, shop } = companies[id];
  const CONTEXT = process.env.KAVAL_CONTEXT || companies[id].context;
  const PROM = ports.prometheus;
  const home = join(HOME, id);
  mkdirSync(home, { recursive: true });

  /** A private file made once, so sign-ins and waiting approvals survive a restart. */
  function keep(file: string, make: () => string): string {
    const path = join(home, file);
    if (!existsSync(path)) writeFileSync(path, make(), { mode: 0o600 });
    return readFileSync(path, "utf8").trim();
  }
  const secret = keep("secret", () => hex(32));
  const codes = keep("access.txt", () => `Operator:approver:${hex(5)}\nObserver:viewer:${hex(5)}\n`);
  const webhook = hex(24);

  // A kubeconfig that holds only the restricted account, never this laptop's admin sign-in.
  const kubeconfig = join(home, "kubeconfig");
  const admin = (...args: string[]) => execFileSync("kubectl", ["--context", CONTEXT, ...args], { encoding: "utf8" });
  let cluster: object;
  let token: string;
  if (remote) {
    const api = (await forward(remote.link, `${id}/cluster`, 0)).address() as AddressInfo;
    cluster = { server: `https://127.0.0.1:${api.port}`, "certificate-authority-data": remote.ca, "tls-server-name": remote.name };
    token = remote.token;
  } else {
    cluster = JSON.parse(admin("config", "view", "--raw", "--minify", "-o", "json")).clusters[0].cluster;
    token = admin("create", "token", "kaval", "-n", namespace, "--duration=24h").trim();
  }
  writeFileSync(
    kubeconfig,
    JSON.stringify({
      apiVersion: "v1",
      kind: "Config",
      clusters: [{ name: id, cluster }],
      users: [{ name: "kaval", user: { token } }],
      contexts: [{ name: "kaval", context: { cluster: id, user: "kaval", namespace } }],
      "current-context": "kaval",
    }),
    { mode: 0o600 },
  );

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    KUBECONFIG: kubeconfig,
    // The free tier allows gemini-3.5-flash only 20 requests a day, about two investigations.
    GEMINI_MODEL: process.env.KAVAL_ATLAS_MODEL || "gemini-3.5-flash-lite",
    KAVAL_LIVE: "true",
    KAVAL_COMPANY: id,
    KAVAL_STACK: id,
    KAVAL_NAMESPACE: namespace,
    KAVAL_POD_LOGS: "true",
    KAVAL_CODE_FIX: String(!remote || dockerHere),
    // The shops' own images are on the other laptop. The checks need only Node.
    ...(remote ? { KAVAL_SHOPS_LINK: joinCode!, KAVAL_SANDBOX_IMAGE: SANDBOX } : {}),
    KAVAL_RELEASES_DIR: join(home, "releases"),
    // Both shops are read every 2 s and get steady traffic, so short windows are enough. Tested on
    // 12 real incidents: 5 s per reading named the right service 20 s after the first error.
    KAVAL_STEP_S: "5",
    KAVAL_RATE_WINDOW: "30s",
    KAVAL_INVESTIGATE_DELAY_S: process.env.KAVAL_INVESTIGATE_DELAY_S || "13",
    KAVAL_RECOVER_WINDOW_S: "8",
    KAVAL_RECOVER_S: "2",
    KAVAL_RECOVER_TICK_S: "1",
    KAVAL_GIVE_UP_S: "90",
    KAVAL_SECRET: secret,
    KAVAL_WEBHOOK_TOKEN: webhook,
    KAVAL_ACCESS_CODES: codes.replace(/\r?\n/g, ","),
    KAVAL_COOKIE_SECURE: "false",
    KAVAL_DATA_DIR: join(home, "data"),
    PROM_URL: `http://127.0.0.1:${PROM}`,
    JAEGER_URL: `http://127.0.0.1:${ports.jaeger}`,
    NEXT_TELEMETRY_DISABLED: "1",
  };
  // Keep this demo out of the team's online storage and away from other log stores.
  // Shared email sign-ins would open every company, so only this company's codes count.
  for (const k of ["KAVAL_USERS", "KV_REST_API_URL", "KV_REST_API_TOKEN", "UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN", "LOKI_URL", "OPENSEARCH_URL", "KAVAL_LAB_TOKEN"])
    delete env[k];

  /** A tunnel ends whenever its pod is replaced, so open it again. */
  function tunnel(service: string, map: string) {
    const c = spawn("kubectl", ["--context", CONTEXT, "port-forward", "-n", namespace, `svc/${service}`, map], { stdio: "ignore" });
    children.add(c);
    c.on("exit", () => {
      children.delete(c);
      if (!stopping) setTimeout(() => tunnel(service, map), 2000);
    });
  }
  if (remote) for (const name of ["prometheus", "jaeger", "shop"] as const) await forward(remote.link, `${id}/${name}`, ports[name]);
  else {
    tunnel("prometheus", `${PROM}:9090`);
    tunnel("jaeger", `${ports.jaeger}:16686`);
    tunnel(shop, `${ports.shop}:8080`);
  }

  const next = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(ports.kaval)], { env, stdio: "inherit" });
  children.add(next);
  next.on("exit", (code) => stop(code ?? 1));

  // ---- Prometheus alerts -> Kaval's webhook. Alertmanager would do this inside a cluster.

  let sent = new Map<string, PromAlert>();
  let warned = false;
  async function relay() {
    try {
      const r = await fetch(`http://127.0.0.1:${PROM}/api/v1/alerts`, { signal: AbortSignal.timeout(4000) });
      if (!r.ok) throw new Error(`Prometheus replied HTTP ${r.status}`);
      const all = ((await r.json()) as { data: { alerts: PromAlert[] } }).data.alerts;
      const firing = new Map(all.filter((a) => a.state === "firing").map((a) => [JSON.stringify(a.labels), a]));
      const alerts = [
        ...[...firing].filter(([k]) => !sent.has(k)).map(([, a]) => ({ ...a, status: "firing", startsAt: a.activeAt })),
        ...[...sent].filter(([k]) => !firing.has(k)).map(([, a]) => ({ ...a, status: "resolved", startsAt: a.activeAt })),
      ];
      if (alerts.length) {
        const res = await fetch(`http://127.0.0.1:${ports.kaval}/api/live/alert`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${webhook}` },
          body: JSON.stringify({ alerts }),
          signal: AbortSignal.timeout(10000),
        });
        if (!res.ok) throw new Error(`Kaval replied HTTP ${res.status}`);
        for (const a of alerts) console.log(` ${name}: alert ${a.status}: ${a.labels.alertname} on ${a.labels.service_name}`);
      }
      sent = firing; // only after Kaval accepted them, so a failed delivery is tried again
      warned = false;
    } catch (e) {
      if (!warned) console.log(` ${name}: waiting for Prometheus or Kaval: ${(e as Error).message}`);
      warned = true;
    }
    setTimeout(relay, 1000);
  }
  setTimeout(relay, 4000);

  console.log(
    `\n ${name}\n   Shop         http://127.0.0.1:${ports.shop}\n   Prometheus   http://127.0.0.1:${PROM}\n   Traces       http://127.0.0.1:${ports.jaeger}\n   Access codes ${join(home, "access.txt")}  (the last part of each line)`,
  );
  return { id, port: ports.kaval, codes: env.KAVAL_ACCESS_CODES! };
}

/** Opens Kaval and the shops to the network, and with --lan Prometheus and Jaeger too. Only Kaval asks for a sign-in. */
async function openToNetwork(doors: Door[]) {
  const shared = (id: Id) => {
    const { shop, prometheus, jaeger } = companies[id].ports;
    return [{ what: "shop", port: shop }, ...(lan ? [{ what: "Prometheus", port: prometheus }, { what: "traces", port: jaeger }] : [])];
  };
  const addresses = lanAddresses();
  if (!addresses.length) return console.warn(" WARNING: this laptop is not on a network, so nothing was opened. Connect to wifi and start again.");
  for (const address of addresses) {
    try {
      // Kaval listens itself, so it still sees who is guessing access codes.
      await new Promise<void>((done, fail) => gateway(doors).once("error", fail).listen(APP, address, done));
      for (const id of chosen) for (const { port } of shared(id)) await openPort(address, port);
    } catch (e) {
      console.warn(` WARNING: could not open everything on ${address}: ${(e as Error).message}`);
      continue;
    }
    console.log(` On other devices on this network:\n\n   Kaval                     http://${address}:${APP}`);
    for (const id of chosen) for (const { what, port } of shared(id)) console.log(`   ${`${companies[id].name} ${what}`.padEnd(25)} http://${address}:${port}`);
    console.log();
  }
  console.log(" Anyone on this network can open these pages. Kaval still needs an access code. Use a network you trust.\n");
}

/** Signs in to the shops laptop, and keeps copies of the releases it ships so Kaval can read their code. */
async function joinShops(link: Link): Promise<Partial<Record<Id, Remote>>> {
  const got = (await ask(link, "GET", "/setup")) as { time: number; companies: Record<Id, Omit<Remote, "link">> };
  const skew = Math.round((Date.now() - got.time) / 1000);
  if (Math.abs(skew) > 2) console.warn(` WARNING: the two laptops' clocks differ by ${Math.abs(skew)} s. Turn on automatic time on both, or Kaval will look at the wrong minutes.`);
  try {
    execFileSync("docker", ["info"], { stdio: "ignore", timeout: 15000 });
    dockerHere = true;
    const pull = spawn("docker", ["pull", "-q", SANDBOX], { stdio: "ignore" });
    pull.on("exit", (code) => code && console.warn(` WARNING: could not download ${SANDBOX}, so Gemini's patches cannot be checked.`));
  } catch {
    console.warn(" Docker is not running on this laptop, so Gemini will not write code patches. Everything else works.");
  }
  const sync = async () => {
    const list = (await ask(link, "GET", "/releases").catch(() => [])) as { company: Id; tag: string; source: string; notes: string }[];
    for (const r of list) {
      if (!chosen.includes(r.company) || !/^[a-z]+-[0-9a-f]{8}$/.test(r.tag)) continue;
      const dir = join(HOME, r.company, "releases", r.tag);
      if (existsSync(join(dir, companies[r.company].patch.file))) continue;
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "notes.txt"), r.notes);
      writeFileSync(join(dir, companies[r.company].patch.file), r.source);
    }
    setTimeout(sync, 5000);
  };
  void sync();
  return Object.fromEntries(chosen.map((id) => [id, { link, ...got.companies[id] }]));
}

async function main() {
  const remotes = link ? await joinShops(link) : {};
  const doors = await Promise.all(chosen.map((id) => startCompany(id, remotes[id])));
  gateway(doors)
    .on("error", (e) => {
      console.error(`Could not open port ${APP}: ${e.message}`);
      stop(1);
    })
    .listen(APP, "127.0.0.1", () => {
      console.log(`\n Kaval          http://127.0.0.1:${APP}   (your access code decides the company)\n`);
      if (share) void openToNetwork(doors);
    });
}
main().catch((e) => {
  console.error((e as Error).message);
  stop(1);
});
