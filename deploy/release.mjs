// Ships a release of a company's one patchable file, as a small CI/CD pipeline would.
//
//   npm run atlas:release -- offer             test, build and deploy deploy/atlas/releases/offer
//   npm run nightshift:release -- frontrow     the same for Night Shift
//   node deploy/release.mjs <company> build <folder> <tag>    build only (Kaval uses this for its fixes)
//
// It keeps the source of every release in .kaval/<company>/releases/<tag>, which is how Kaval
// knows what code a running image contains. When the shops run on another laptop (KAVAL_SHOPS_LINK),
// that laptop builds the image, because the cluster is there.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ask, parseCode } from "./link.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const [company, what, folderArg, tagArg] = process.argv.slice(2);
const companies = JSON.parse(readFileSync(join(here, "companies.json"), "utf8"));
if (!Object.hasOwn(companies, company ?? "")) throw Error("Which company? " + Object.keys(companies).join(" or "));
const { base, image, namespace, context, patch } = companies[company];
const { service, file } = patch;
const ownTest = file.replace(/\.mjs$/, ".test.mjs");
const CLUSTER = process.env.KAVAL_CLUSTER || "atlas";
const store = resolve(process.env.KAVAL_RELEASES_DIR || join(here, "../.kaval", company, "releases"));
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8", timeout: 90000, ...opts });

const link = parseCode(process.env.KAVAL_SHOPS_LINK ?? "");

async function build(folder, tag) {
  if (!/^[a-z]+-[0-9a-f]{8}$/.test(tag)) throw Error("Bad release name: " + tag);
  if (link) await ask(link, "POST", "/build", { company, tag, source: readFileSync(join(folder, file), "utf8") });
  else buildHere(folder, tag);
  const kept = join(store, tag);
  mkdirSync(kept, { recursive: true });
  cpSync(join(folder, file), join(kept, file));
  const notes = join(folder, "notes.txt");
  writeFileSync(join(kept, "notes.txt"), existsSync(notes) ? readFileSync(notes, "utf8") : "");
}

function buildHere(folder, tag) {
  const ctx = mkdtempSync(join(tmpdir(), "release-"));
  try {
    cpSync(join(folder, file), join(ctx, file));
    writeFileSync(join(ctx, "Dockerfile"), `FROM ${base}\nENV RELEASE=${tag}\nCOPY ${file} /app/${file}\n`);
    run("docker", ["build", "-q", "-t", `${image}:${tag}`, ctx]);
    run("kind", ["load", "docker-image", `${image}:${tag}`, "--name", CLUSTER]);
  } finally {
    rmSync(ctx, { recursive: true, force: true });
  }
}

function test(folder) {
  const dir = mkdtempSync(join(tmpdir(), "release-test-"));
  try {
    cpSync(join(folder, file), join(dir, file));
    cpSync(join(here, company, ownTest), join(dir, ownTest));
    run(process.execPath, ["--test", ownTest], { cwd: dir });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (what === "build") {
  await build(resolve(folderArg), tagArg);
} else {
  if (!/^[a-z]+$/.test(what ?? "") || !existsSync(join(here, company, "releases", what))) throw Error("Which release? See deploy/" + company + "/releases");
  const folder = join(here, company, "releases", what);
  const tag = what + "-" + createHash("sha256").update(readFileSync(join(folder, file))).digest("hex").slice(0, 8);
  test(folder);
  console.log("Tests passed");
  await build(folder, tag);
  console.log(`Built ${image}:${tag}`);
  console.log(run("kubectl", ["--context", process.env.KAVAL_CONTEXT || context, "-n", namespace, "set", "image", "deployment/" + service, `${service}=${image}:${tag}`]).trim());
}
