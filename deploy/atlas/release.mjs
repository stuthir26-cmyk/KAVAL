// Ships a pricing release, as a small CI/CD pipeline would.
//
//   npm run atlas:release -- offer        test, build and deploy deploy/atlas/releases/offer
//   node deploy/atlas/release.mjs build <folder> <tag>    build only (Kaval uses this for its fixes)
//
// It keeps the source of every release in .kaval/atlas/releases/<tag>, which is how Kaval
// knows what code a running image contains.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const BASE_IMAGE = "atlas:v5";
const CLUSTER = process.env.KAVAL_CLUSTER || "atlas";
const store = resolve(process.env.KAVAL_RELEASES_DIR || join(here, "../../.kaval/atlas/releases"));
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8", timeout: 90000, ...opts });

function build(folder, tag) {
  if (!/^[a-z]+-[0-9a-f]{8}$/.test(tag)) throw Error("Bad release name: " + tag);
  const ctx = mkdtempSync(join(tmpdir(), "atlas-release-"));
  try {
    cpSync(join(folder, "pricing.mjs"), join(ctx, "pricing.mjs"));
    writeFileSync(join(ctx, "Dockerfile"), `FROM ${BASE_IMAGE}\nCOPY pricing.mjs /app/pricing.mjs\n`);
    run("docker", ["build", "-q", "-t", "atlas:" + tag, ctx]);
    run("kind", ["load", "docker-image", "atlas:" + tag, "--name", CLUSTER]);
  } finally {
    rmSync(ctx, { recursive: true, force: true });
  }
  const kept = join(store, tag);
  mkdirSync(kept, { recursive: true });
  cpSync(join(folder, "pricing.mjs"), join(kept, "pricing.mjs"));
  const notes = join(folder, "notes.txt");
  writeFileSync(join(kept, "notes.txt"), existsSync(notes) ? readFileSync(notes, "utf8") : "");
}

function test(folder) {
  const dir = mkdtempSync(join(tmpdir(), "atlas-test-"));
  try {
    cpSync(join(folder, "pricing.mjs"), join(dir, "pricing.mjs"));
    cpSync(join(here, "pricing.test.mjs"), join(dir, "pricing.test.mjs"));
    run(process.execPath, ["--test", "pricing.test.mjs"], { cwd: dir });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const [what, folderArg, tagArg] = process.argv.slice(2);
if (what === "build") {
  build(resolve(folderArg), tagArg);
} else {
  if (!/^[a-z]+$/.test(what ?? "") || !existsSync(join(here, "releases", what))) throw Error("Which release? Try: npm run atlas:release -- offer");
  const folder = join(here, "releases", what);
  const tag = what + "-" + createHash("sha256").update(readFileSync(join(folder, "pricing.mjs"))).digest("hex").slice(0, 8);
  test(folder);
  console.log("Tests passed");
  build(folder, tag);
  console.log("Built atlas:" + tag);
  console.log(run("kubectl", ["--context", process.env.KAVAL_CONTEXT || "kind-atlas", "-n", "atlas", "set", "image", "deployment/pricing", "pricing=atlas:" + tag]).trim());
}
