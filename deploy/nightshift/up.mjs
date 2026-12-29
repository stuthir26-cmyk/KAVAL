// Puts Night Shift on the cluster: npm run nightshift:up
// Safe to run again. It keeps the existing secrets and tickets.

import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";

const run = (cmd, args, input) => execFileSync(cmd, args, { encoding: "utf8", input, stdio: [input ? "pipe" : "ignore", "pipe", "inherit"] }).trim();
const kubectl = (...args) => run("kubectl", ["--context", "kind-atlas", ...args]);
const apply = (object) => run("kubectl", ["--context", "kind-atlas", "apply", "-f", "-"], JSON.stringify(object));

console.log("Building the image");
run("docker", ["build", "-q", "-f", "deploy/nightshift/Dockerfile", "-t", "nightshift:v1", "."]);
run("kind", ["load", "docker-image", "nightshift:v1", "--name", "atlas"]);
apply({ apiVersion: "v1", kind: "Namespace", metadata: { name: "nightshift" } });
if (!kubectl("get", "secret", "nightshift-secrets", "-n", "nightshift", "--ignore-not-found", "-o", "name")) {
  const hex = () => randomBytes(24).toString("hex");
  // Sent on stdin, so the values never appear in a command line.
  apply({ apiVersion: "v1", kind: "Secret", metadata: { name: "nightshift-secrets", namespace: "nightshift" }, stringData: { token: hex(), "db-password": hex() } });
}
const files = ["database", "jaeger", "alerts", "prometheus", "kaval-access", "services"].flatMap((f) => ["-f", `deploy/nightshift/${f}.yaml`]);
console.log(kubectl("apply", ...files));
console.log(kubectl("wait", "--for=condition=Available", "deployment", "--all", "-n", "nightshift", "--timeout=90s"));
