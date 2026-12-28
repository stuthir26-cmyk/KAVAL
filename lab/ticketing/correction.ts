import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, home } from "../shared";
import { minimum, normal, type Release } from "./contract";
import {
  guards,
  source,
  validEdit,
  loadValidator,
  runChecks,
  type Edit,
  type Fixture,
} from "./validation";
import { accepts } from "./rehearsal/guard.mjs";
const root = join(process.cwd(), "lab", "ticketing", "release");
export const sample = JSON.parse(
  readFileSync(join(root, "hold.json"), "utf8"),
) as { seconds: number; label: string };
const read = (name: string) =>
  readFileSync(name, "utf8").replaceAll("\r\n", "\n");
// The integration branch contains the real correction. Only a locally injected
// fault uses the historical validator as the before side of the diff.
const original = () => read(join(root, "..", "rehearsal", "guard.mjs"));
const config = (seconds: number, label: string) =>
  JSON.stringify({ seconds, label }, null, 2) + "\n";
const revision = (cfg: string, code: string) =>
  createHash("sha256").update(cfg).update(code).digest("hex").slice(0, 16);
function write(dir: string, cfg: string, code: string) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "hold.json"), cfg);
  writeFileSync(join(dir, "guard.mjs"), code);
}
export function fixtureFor(
  failed: Release,
  elapsed: number,
  alternate: number,
): Fixture {
  check(
    Number.isInteger(alternate) &&
      alternate > 0 &&
      alternate < minimum &&
      alternate !== failed.seconds,
    "Choose a different unsafe duration between 1 and 29 seconds.",
  );
  return { original: failed.seconds, elapsed, label: failed.label, alternate };
}
export type Review = Awaited<ReturnType<typeof prepare>>;
export async function prepare(
  run: string,
  failed: Release,
  fixture: Fixture,
  edit: Edit,
  origin: string,
) {
  check(validEdit(edit, normal), "Proposal exceeded the allowed changes.");
  const code = source(edit.condition),
    cfg = config(edit.seconds, failed.label);
  const verify = await loadValidator(code);
  const head = revision(cfg, code);
  const dir = join(home, "ticket-reviews", run, head);
  write(join(dir, "before"), config(failed.seconds, failed.label), original());
  write(join(dir, "after"), cfg, code);
  let diff = "";
  try {
    execFileSync(
      "git",
      [
        "-c",
        "core.autocrlf=false",
        "diff",
        "--no-index",
        "--no-ext-diff",
        "--",
        "before",
        "after",
      ],
      { cwd: dir, encoding: "utf8", windowsHide: true },
    );
  } catch (e) {
    const error = e as { status: number; stdout: string };
    if (error.status !== 1) throw e;
    diff = error.stdout
      .replaceAll("a/before/", "a/lab/ticketing/release/")
      .replaceAll("b/after/", "b/lab/ticketing/release/");
  }
  const red = runChecks(failed, accepts, fixture);
  const green = runChecks(
    { ...failed, seconds: edit.seconds },
    verify,
    fixture,
  );
  const ready =
    red.some((r) => !r.pass) && green.every((r) => r.pass) && !!diff;
  return {
    head,
    base: revision(config(failed.seconds, failed.label), original()),
    origin,
    diff,
    red,
    green,
    fixture,
    ready,
    at: Date.now(),
  };
}
export async function validated(run: string, review: Review, failed: Release) {
  const dir = join(home, "ticket-reviews", run, review.head, "after");
  const cfg = read(join(dir, "hold.json")),
    code = read(join(dir, "guard.mjs"));
  check(
    review.ready &&
      revision(cfg, code) === review.head &&
      cfg === config(normal, failed.label),
    "Source changed. Prepare a new review.",
  );
  const validate = await loadValidator(code);
  check(
    runChecks({ ...failed, seconds: normal }, validate, review.fixture).every(
      (r) => r.pass,
    ),
    "Regression failure.",
  );
  return {
    validate,
    configuration: JSON.parse(cfg) as { seconds: number; label: string },
  };
}
export function offlineEdit() {
  return { seconds: normal, condition: guards[0] };
}
