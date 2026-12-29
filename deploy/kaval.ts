// Runs Kaval on this laptop, outside the cluster, for one or more companies on Kubernetes.
//
//   npm run build && npm run kaval              every company in companies.json
//   npm run kaval -- nightshift                 only that one
//   npm run kaval -- --share                    also open Kaval and the shops to this Wi-Fi network
//
// Everyone uses one address, and the access code decides which company they enter. Each company
// has its own Kaval process: its own data, sign-ins and restricted cluster account
// (kaval-access.yaml), its own private tunnels to Prometheus and Jaeger, and its own alerts.

import { loadEnvConfig } from "@next/env";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { join, resolve } from "node:path";
import companies from "./companies.json";
import { gateway, type Door } from "./gateway";

type Id = keyof typeof companies;
const APP = Number(process.env.KAVAL_APP_PORT || 3290);
const HOME = resolve(process.env.KAVAL_HOME || ".kaval");
const SHARE = process.argv.includes("--share");
const asked = process.argv.slice(2).filter((a) => a !== "--share");
// Only the front door and the shops are ever shared. Prometheus, Jaeger and each Kaval stay private.
const LISTEN = SHARE ? "0.0.0.0" : "127.0.0.1";
const addresses = () =>
  Object.entries(networkInterfaces())
    .filter(([name]) => /^(wl|en|eth)/.test(name))
    .flatMap(([, list]) => (list ?? []).filter((a) => a.family === "IPv4" && !a.internal).map((a) => a.address));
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

function startCompany(id: Id): Door {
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
  const { cluster } = JSON.parse(admin("config", "view", "--raw", "--minify", "-o", "json")).clusters[0];
  const token = admin("create", "token", "kaval", "-n", namespace, "--duration=24h").trim();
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
    KAVAL_CODE_FIX: "true",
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
  function tunnel(service: string, map: string, address = "127.0.0.1") {
    const c = spawn("kubectl", ["--context", CONTEXT, "port-forward", "--address", address, "-n", namespace, `svc/${service}`, map], { stdio: "ignore" });
    children.add(c);
    c.on("exit", () => {
      children.delete(c);
      if (!stopping) setTimeout(() => tunnel(service, map, address), 2000);
    });
  }
  tunnel("prometheus", `${PROM}:9090`);
  tunnel("jaeger", `${ports.jaeger}:16686`);
  tunnel(shop, `${ports.shop}:8080`, LISTEN);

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
    `\n ${name}\n   Shop         http://127.0.0.1:${ports.shop}\n   Traces       http://127.0.0.1:${ports.jaeger}\n   Access codes ${join(home, "access.txt")}  (the last part of each line)`,
  );
  return { id, port: ports.kaval, codes: env.KAVAL_ACCESS_CODES! };
}

const doors = chosen.map(startCompany);
gateway(doors)
  .on("error", (e) => {
    console.error(`Could not open port ${APP}: ${e.message}`);
    stop(1);
  })
  .listen(APP, LISTEN, () => {
    console.log(`\n Kaval          http://127.0.0.1:${APP}   (your access code decides the company)\n`);
    if (!SHARE) return;
    console.log(" Shared: anyone on this network can open these. Kaval still needs an access code.");
    for (const ip of addresses()) {
      console.log(`   Kaval        http://${ip}:${APP}`);
      for (const id of chosen) console.log(`   ${companies[id].name.padEnd(12)} http://${ip}:${companies[id].ports.shop}`);
    }
    console.log("");
  });
