// Runs Kaval on this laptop, outside the cluster, watching Atlas on Kubernetes.
//
//   npm run build && npm run atlas
//
// It signs in to the cluster as the restricted "kaval" account (kaval-access.yaml), opens a
// private tunnels to Prometheus and Jaeger, and hands Prometheus's alerts to Kaval's webhook.

import { loadEnvConfig } from "@next/env";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const APP = Number(process.env.KAVAL_APP_PORT || 3290);
const PROM = Number(process.env.KAVAL_PROM_PORT || 9390);
const JAEGER = Number(process.env.KAVAL_JAEGER_PORT || 16686);
const CONTEXT = process.env.KAVAL_CONTEXT || "kind-atlas";
const home = resolve(".kaval/atlas");
mkdirSync(home, { recursive: true });
loadEnvConfig(process.cwd());

if (!existsSync(".next/BUILD_ID")) {
  console.error("Build Kaval first: npm run build");
  process.exit(1);
}

/** A private file made once, so sign-ins and waiting approvals survive a restart. */
function keep(name: string, make: () => string): string {
  const file = join(home, name);
  if (!existsSync(file)) writeFileSync(file, make(), { mode: 0o600 });
  return readFileSync(file, "utf8").trim();
}
const hex = (n: number) => randomBytes(n).toString("hex");
const secret = keep("secret", () => hex(32));
const codes = keep("access.txt", () => `Operator:approver:${hex(5)}\nObserver:viewer:${hex(5)}`);
const webhook = hex(24);

// A kubeconfig that holds only the restricted account, never this laptop's admin sign-in.
const kubeconfig = join(home, "kubeconfig");
const admin = (...args: string[]) => execFileSync("kubectl", ["--context", CONTEXT, ...args], { encoding: "utf8" });
const { cluster } = JSON.parse(admin("config", "view", "--raw", "--minify", "-o", "json")).clusters[0];
const token = admin("create", "token", "kaval", "-n", "atlas", "--duration=24h").trim();
writeFileSync(
  kubeconfig,
  JSON.stringify({
    apiVersion: "v1",
    kind: "Config",
    clusters: [{ name: "atlas", cluster }],
    users: [{ name: "kaval", user: { token } }],
    contexts: [{ name: "kaval", context: { cluster: "atlas", user: "kaval", namespace: "atlas" } }],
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
  KAVAL_STACK: "atlas",
  KAVAL_NAMESPACE: "atlas",
  KAVAL_POD_LOGS: "true",
  KAVAL_CODE_FIX: "true",
  KAVAL_RELEASES_DIR: join(home, "releases"),
  KAVAL_SECRET: secret,
  KAVAL_WEBHOOK_TOKEN: webhook,
  KAVAL_ACCESS_CODES: codes.replace(/\r?\n/g, ","),
  KAVAL_COOKIE_SECURE: "false",
  KAVAL_DATA_DIR: join(home, "data"),
  PROM_URL: `http://127.0.0.1:${PROM}`,
  JAEGER_URL: `http://127.0.0.1:${JAEGER}`,
  NEXT_TELEMETRY_DISABLED: "1",
};
// Keep this demo out of the team's online storage and away from other log stores.
for (const k of ["KV_REST_API_URL", "KV_REST_API_TOKEN", "UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN", "LOKI_URL", "OPENSEARCH_URL", "KAVAL_LAB_TOKEN"])
  delete env[k];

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

/** A tunnel ends whenever its pod is replaced, so open it again. */
function tunnel(service: string, ports: string) {
  const c = spawn("kubectl", ["--context", CONTEXT, "port-forward", "-n", "atlas", `svc/${service}`, ports], { stdio: "ignore" });
  children.add(c);
  c.on("exit", () => {
    children.delete(c);
    if (!stopping) setTimeout(() => tunnel(service, ports), 1000);
  });
}
tunnel("prometheus", `${PROM}:9090`);
tunnel("jaeger", `${JAEGER}:16686`);

const next = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(APP)], { env, stdio: "inherit" });
children.add(next);
next.on("exit", (code) => stop(code ?? 1));

// ---- Prometheus alerts -> Kaval's webhook. Alertmanager would do this inside a cluster.

interface PromAlert {
  state: string;
  labels: Record<string, string>;
  annotations: Record<string, string>;
  activeAt: string;
}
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
      const res = await fetch(`http://127.0.0.1:${APP}/api/live/alert`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${webhook}` },
        body: JSON.stringify({ alerts }),
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) throw new Error(`Kaval replied HTTP ${res.status}`);
      for (const a of alerts) console.log(` Alert ${a.status}: ${a.labels.alertname} on ${a.labels.service_name}`);
    }
    sent = firing; // only after Kaval accepted them, so a failed delivery is tried again
    warned = false;
  } catch (e) {
    if (!warned) console.log(` Waiting for Prometheus or Kaval: ${(e as Error).message}`);
    warned = true;
  }
  setTimeout(relay, 5000);
}
setTimeout(relay, 4000);

console.log(`\n Kaval        http://127.0.0.1:${APP}\n Traces       http://127.0.0.1:${JAEGER}\n Access codes ${join(home, "access.txt")}  (the last part of each line)\n`);
