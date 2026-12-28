import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  mkdtempSync,
} from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  check,
  Failure,
  home,
  provider,
  secret,
  endpoints,
  steps,
  now,
  type Step,
  type Profile,
  type Revision,
} from "./shared";
import { validate as before } from "./release/initial.mjs";
import { validate as guarded } from "./release/corrected.mjs";

const template = (f: string) =>
  readFileSync(
    join(process.cwd(), "lab", "release", f + ".mjs"),
    "utf8",
  ).replaceAll("\r\n", "\n");
const repo = (run: string) => join(home, "releases", run);
function git(run: string, ...args: string[]) {
  return execFileSync(
    "git",
    [
      "-c",
      "user.name=Insurance Lab",
      "-c",
      "user.email=release@localhost",
      "-c",
      "commit.gpgSign=false",
      "-c",
      "core.autocrlf=false",
      "-c",
      "core.hooksPath=.disabled-hooks",
      ...args,
    ],
    { cwd: repo(run), encoding: "utf8", windowsHide: true, timeout: 6000 },
  ).trim();
}
function commit(
  run: string,
  routes: typeof endpoints,
  tested: boolean,
  message: string,
): Revision {
  const path = repo(run);
  mkdirSync(path, { recursive: true });
  if (!existsSync(join(path, ".git"))) git(run, "init", "-q", "-b", "sandbox");
  writeFileSync(
    join(path, "routes.json"),
    JSON.stringify(routes, null, 2) + "\n",
  );
  writeFileSync(
    join(path, "validate.mjs"),
    template(tested ? "corrected" : "initial"),
  );
  if (tested)
    writeFileSync(join(path, "regression.mjs"), template("regression"));
  git(
    run,
    "add",
    "routes.json",
    "validate.mjs",
    ...(tested ? ["regression.mjs"] : []),
  );
  git(run, "commit", "--allow-empty", "-qm", message);
  return {
    version: git(run, "rev-parse", "--short=12", "HEAD"),
    routes,
    at: now(),
  };
}
export function first(run: string) {
  return commit(run, endpoints, false, "Initial payment routing");
}
export async function probe(service: Step, path: string, intent?: string) {
  check(/^\/v\d+\/[a-z]+$/.test(path), "Unexpected provider route");
  const r = await fetch(provider + path, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer " + secret,
    },
    body: JSON.stringify({ probe: !intent, intent, service }),
    signal: AbortSignal.timeout(1500),
  });
  await r.text();
  return r.status;
}
export async function publish(
  run: string,
  profile: Profile,
  protectedRelease = false,
) {
  const routes = { ...endpoints };
  if (profile !== "policy") routes.checkout = "/v2/authorize";
  if (profile !== "payment") routes.issuance = "/v2/issue";
  if (protectedRelease)
    await verify(routes).catch((e: Error) => {
      throw new Failure("Release blocked · " + e.message);
    });
  else await before(routes);
  return commit(
    run,
    routes,
    protectedRelease,
    "Update insurer provider endpoints",
  );
}
export async function verify(routes: typeof endpoints) {
  await guarded(routes, probe);
}
function testRevision(
  run: string,
  rev: Revision,
  failure: Revision,
  guard: boolean,
) {
  const dir = mkdtempSync(join(home, "test-"));
  // Only execute the bundled validator if the Git blob is byte-for-byte identical.
  const src = git(run, "show", rev.version + ":validate.mjs");
  check(
    src === template(guard ? "corrected" : "initial").trim(),
    "Validator changed. Refusing to execute.",
  );
  const routes = JSON.parse(git(run, "show", rev.version + ":routes.json"));
  check(
    steps.every(
      (k) => routes[k] === rev.routes[k] && /^\/v\d+\/[a-z]+$/.test(routes[k]),
    ),
    "Unexpected revision",
  );
  writeFileSync(join(dir, "routes.json"), JSON.stringify(routes));
  writeFileSync(join(dir, "validate.mjs"), src);
  writeFileSync(join(dir, "regression.mjs"), template("regression"));
  const output = spawnSync(
    process.execPath,
    ["--test", "--test-reporter=spec", "regression.mjs"],
    {
      cwd: dir,
      timeout: 12000,
      windowsHide: true,
      encoding: "utf8",
      env: {
        ...process.env,
        NODE_OPTIONS: "",
        PROVIDER: provider,
        KAVAL_LAB_TOKEN: secret,
        ORIGINAL_FAILURE: JSON.stringify(failure.routes),
      },
    },
  );
  check(output.status !== null, "Regression runner did not finish");
  return {
    revision: rev.version,
    code: output.status,
    log: (output.stdout + output.stderr)
      .replaceAll(pathToFileURL(dir).href, ".")
      .replaceAll(dir, ".")
      .slice(0, 3200),
  };
}
export type Proof = ReturnType<typeof candidate>;
export function candidate(run: string, failed: Revision, restored: Revision) {
  const corrected = commit(
    run,
    restored.routes,
    true,
    "Restore verified routes and block incompatible releases",
  );
  const red = testRevision(run, failed, failed, false);
  const green = testRevision(run, corrected, failed, true);
  const diff = git(
    run,
    "diff",
    "--no-ext-diff",
    failed.version,
    corrected.version,
    "--",
    "routes.json",
    "validate.mjs",
    "regression.mjs",
  );
  const ready =
    red.code === 1 &&
    green.code === 0 &&
    red.log.includes("route is unavailable") &&
    red.log.includes("404 !== 200") &&
    red.log.includes("Missing expected rejection");
  return { corrected, red, green, ready, diff, created: now() };
}
export function verifyCandidate(run: string, p: Proof, failed: Revision) {
  check(
    p.ready &&
      git(run, "rev-parse", "--short=12", "HEAD") === p.corrected.version,
    "Review is stale or tests failed",
  );
  check(!git(run, "status", "--porcelain"), "Review source has changed");
  check(
    git(run, "show", "HEAD:regression.mjs") === template("regression").trim(),
    "Test suite changed",
  );
  check(
    testRevision(run, p.corrected, failed, true).code === 0,
    "Release check failed",
  );
}
