// Puts the shops on the cluster, each with its own Prometheus and Jaeger.
//
//   npm run shops:up            both
//   npm run nightshift:up       only Night Shift
//
// Safe to run again. It keeps the existing secrets, policies and tickets.

import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";

const companies = JSON.parse(readFileSync("deploy/companies.json", "utf8"));
const CLUSTER = process.env.KAVAL_CLUSTER || "atlas";
const chosen = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(companies);
const run = (cmd, args, input) => execFileSync(cmd, args, { encoding: "utf8", input, stdio: [input ? "pipe" : "ignore", "pipe", "inherit"] }).trim();

if (!run("kind", ["get", "clusters"]).split(/\s+/).includes(CLUSTER)) {
  console.log("Creating the cluster");
  run("kind", ["create", "cluster", "--name", CLUSTER]);
}
for (const id of chosen) {
  if (!Object.hasOwn(companies, id)) throw Error("Unknown company: " + id);
  const { name, namespace, context, base } = companies[id];
  const kubectl = (...args) => run("kubectl", ["--context", process.env.KAVAL_CONTEXT || context, ...args]);
  const apply = (object) => run("kubectl", ["--context", process.env.KAVAL_CONTEXT || context, "apply", "-f", "-"], JSON.stringify(object));

  console.log("Building " + name);
  run("docker", ["build", "-q", "-f", `deploy/${id}/Dockerfile`, "-t", base, "."]);
  run("kind", ["load", "docker-image", base, "--name", CLUSTER]);
  apply({ apiVersion: "v1", kind: "Namespace", metadata: { name: namespace } });
  if (!kubectl("get", "secret", id + "-secrets", "-n", namespace, "--ignore-not-found", "-o", "name")) {
    const hex = () => randomBytes(24).toString("hex");
    // Sent on stdin, so the values never appear in a command line.
    apply({ apiVersion: "v1", kind: "Secret", metadata: { name: id + "-secrets", namespace }, stringData: { token: hex(), "db-password": hex() } });
  }
  const files = readdirSync("deploy/" + id).filter((f) => f.endsWith(".yaml"));
  console.log(kubectl("apply", ...files.flatMap((f) => ["-f", `deploy/${id}/${f}`])));
  console.log("Waiting for it to start. The first time, this downloads Postgres, Prometheus and Jaeger.");
  console.log(kubectl("wait", "--for=condition=Available", "deployment", "--all", "-n", namespace, "--timeout=300s"));
}
