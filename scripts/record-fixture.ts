/*
 * Record a real 15-minute telemetry window from YOUR cluster or local Docker
 * stack into Kaval's fixture format under src/fixtures/recorded/ (Set A), without
 * overwriting the synthetic Set B fixtures in src/fixtures/.
 *
 * Usage:
 *   npx tsx scripts/record-fixture.ts R01 --stack otel --docker-events --no-k8s-events
 *   npx tsx scripts/record-fixture.ts R04 --stack boutique --end 2026-12-01T10:30:00Z
 *
 * Env vars: PROM_URL, optional LOKI_URL, OPENSEARCH_URL, JAEGER_URL, KAVAL_NAMESPACE.
 * Anything unavailable is recorded under `telemetry.missing`, never invented.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { collectLiveTelemetry } from "../src/lib/sources/live";
import type { CauseType, Scenario } from "../src/lib/types";

const args = process.argv.slice(2);
const id = args.find((a) => !a.startsWith("-"));
if (!id) {
  throw new Error(
    "usage: record-fixture.ts <scenario id> [--stack boutique|otel] [--end ISO] [--out dir] [--docker-events] [--no-k8s-events]",
  );
}

function flag(name: string): string | undefined {
  const eq = args.find((a) => a.startsWith(`${name}=`));
  if (eq) return eq.slice(name.length + 1);
  const idx = args.indexOf(name);
  return idx >= 0 ? args[idx + 1] : undefined;
}

const stack = (flag("--stack") === "otel" ? "otel" : "boutique") as "boutique" | "otel";
const endArg = flag("--end");
const endMs = endArg ? Date.parse(endArg) : Date.now();
if (!Number.isFinite(endMs)) throw new Error(`Invalid --end timestamp: ${endArg}`);

const outDir = flag("--out") ?? join(__dirname, "..", "src", "fixtures", "recorded");
const includeDockerEvents = args.includes("--docker-events");
const includeK8sEvents = !args.includes("--no-k8s-events");

(async () => {
  mkdirSync(outDir, { recursive: true });
  const path = join(outDir, `${id}.json`);
  let prev: Partial<Scenario> = {};
  if (existsSync(path)) {
    try {
      prev = JSON.parse(readFileSync(path, "utf8")) as Partial<Scenario>;
    } catch {
      /* start fresh if existing file is unreadable */
    }
  }

  const telemetry = await collectLiveTelemetry({
    endMs,
    stack,
    sourceLabel: `recorded: ${stack === "otel" ? "OpenTelemetry Demo" : "Online Boutique"}`,
    includeDockerEvents,
    includeK8sEvents,
  });

  const faultType = (flag("--fault-type") as CauseType | undefined) ?? prev.fault_type ?? "other";
  const scenario: Scenario = {
    id,
    title: flag("--title") ?? prev.title ?? `Recorded scenario ${id}`,
    fault_type: faultType,
    truth: {
      service: flag("--truth-service") ?? prev.truth?.service ?? "unknown",
      cause_type: faultType,
      cause: flag("--truth-cause") ?? prev.truth?.cause ?? "Fill in known cause after recording",
    },
    provenance: `recorded from ${stack} stack on ${new Date().toISOString()} by scripts/record-fixture.ts`,
    inject:
      flag("--inject") ??
      prev.inject ??
      (stack === "otel" ? `bash scripts/otel/inject.sh ${id}` : `./scripts/inject.sh ${id}`),
    telemetry,
  };

  writeFileSync(path, JSON.stringify(scenario, null, 2) + "\n");
  console.log(
    `wrote ${path}: ${telemetry.services.length} services, ${telemetry.logs.length} logs, ${telemetry.spans.length} spans, ${telemetry.events.length} events, missing: ${telemetry.missing.length}`,
  );
})();
