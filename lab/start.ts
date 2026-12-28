import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { base, home, shop } from "./shared";
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd(), true);
const key = () => randomBytes(32).toString("hex");
const file = join(home, "access.txt");
if (!existsSync(file))
  writeFileSync(
    file,
    "Operator:approver:" +
      key().slice(0, 10) +
      "\nObserver:viewer:" +
      key().slice(0, 10),
    { mode: 0o600 },
  );
const appPort = Number(process.env.KAVAL_APP_PORT || 3280);
const env = {
  ...process.env,
  KAVAL_LIVE: "false",
  KAVAL_ALLOW_APPLY: "false",
  KAVAL_SECRET: key(),
  KAVAL_LAB_TOKEN: key(),
  KAVAL_ACCESS_CODES: readFileSync(file, "utf8").trim().replace(/\r?\n/g, ","),
  KAVAL_RECORDED_DRILL: "true",
  KAVAL_COOKIE_SECURE: "false",
  KAVAL_DATA_DIR: join(home, "replays"),
  NEXT_TELEMETRY_DISABLED: "1",
};
// A rehearsal must never use team storage, cluster credentials or actions.
for (const k of [
  "KV_REST_API_URL",
  "KV_REST_API_TOKEN",
  "UPSTASH_REDIS_REST_URL",
  "UPSTASH_REDIS_REST_TOKEN",
  "PROM_URL",
  "LOKI_URL",
  "OPENSEARCH_URL",
  "JAEGER_URL",
])
  delete (env as NodeJS.ProcessEnv)[k];
const children: ReturnType<typeof spawn>[] = [];
const ticketToken = key();
function start(args: string[], environment: NodeJS.ProcessEnv = env) {
  const child = spawn(process.execPath, args, {
    env: environment,
    stdio: "inherit",
    windowsHide: true,
  });
  children.push(child);
  child.on("exit", (status) => {
    if (!stopping) stop(status ?? 1);
  });
}
let stopping = false;
function stop(status = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill();
  process.exitCode = status;
}
process.on("SIGINT", () => stop());
process.on("SIGTERM", () => stop());
console.log(
  "\n Kaval   " +
    base +
    appPort +
    "/recovery\n Insurer " +
    shop +
    "\n Night Shift " +
    base +
    (Number(process.env.KAVAL_LAB_PORT || 4280) + 3) +
    "\n Local access codes in " +
    file +
    "\n",
);
for (const name of ["payments", "insurer", "monitor"])
  start(["--import", "tsx", "lab/" + name + ".ts"]);
// Customer service gets only its own loopback secret and no model or operator credentials.
const ticketEnv: NodeJS.ProcessEnv = {
  NODE_ENV: process.env.NODE_ENV,
  PATH: process.env.PATH,
  SystemRoot: process.env.SystemRoot,
  TEMP: process.env.TEMP,
  TMP: process.env.TMP,
  HOME: process.env.HOME,
  KAVAL_APP_PORT: String(appPort),
  KAVAL_LAB_PORT: process.env.KAVAL_LAB_PORT,
  KAVAL_LAB_DIR: home,
  KAVAL_LAB_TOKEN: ticketToken,
};
start(["--import", "tsx", "lab/ticketing/server/index.ts"], ticketEnv);
start(["--import", "tsx", "lab/ticketing/monitor.ts"], {
  ...ticketEnv,
  GEMINI_API_KEY: process.env.GEMINI_API_KEY,
  GEMINI_MODEL: process.env.GEMINI_MODEL,
});
Object.assign(env, { KAVAL_TICKET_TOKEN: ticketToken });
start([
  "node_modules/next/dist/bin/next",
  process.argv.includes("--built") ? "start" : "dev",
  "-H",
  "127.0.0.1",
  "-p",
  String(appPort),
]);
