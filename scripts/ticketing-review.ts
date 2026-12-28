// Prepare an isolated two-file review. Network calls require an explicit --publish.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { check, home } from "../lab/shared";
import { diagnosed, incidentFor, verified } from "../lab/ticketing/contract";
import { validated } from "../lab/ticketing/correction";
import type { Snapshot } from "../lab/ticketing/server";
const repo = "stuthir26-cmyk/KAVAL",
  base = "feature/phase-2-ticketing";
function git(args: string[], input?: string, env = process.env) {
  return execFileSync("git", args, {
    env,
    input,
    encoding: "utf8",
    windowsHide: true,
    timeout: 30000,
  }).trimEnd();
}
async function main() {
  check(
    git(["branch", "--show-current"]) === base,
    "Run from the ticketing integration branch.",
  );
  check(
    !git(["status", "--porcelain"]),
    "Commit or move unrelated edits before preparing a review.",
  );
  const parent = git(["rev-parse", "HEAD"]);
  const { state: s, review } = JSON.parse(
    readFileSync(join(home, "ticketing.json"), "utf8"),
  ) as Snapshot;
  const a = diagnosed(s);
  check(
    verified(s) && s.failed && a && review?.ready,
    "Prepare and verify a correction first.",
  );
  const incident = incidentFor(a);
  check(
    /^INC-[0-9A-F]{8}$/.test(incident) &&
      /^NIGHT-[0-9A-F]{8}$/.test(s.run) &&
      /^[a-f0-9]{16}$/.test(review.head),
    "Invalid evidence.",
  );
  await validated(s.run, review, s.failed);
  const branch = "demo/" + incident + "/fix";
  const work = join(home, "ticket-reviews", s.run, review.head);
  const index = {
    ...process.env,
    GIT_INDEX_FILE: join(mkdtempSync(join(tmpdir(), "kaval-review-")), "index"),
  };
  git(["read-tree", parent], undefined, index);
  const paths = ["guard.mjs", "hold.json"];
  for (const name of paths) {
    const path = "lab/ticketing/release/" + name;
    const before = readFileSync(join(work, "before", name), "utf8").replaceAll(
      "\r\n",
      "\n",
    );
    check(
      git(["show", parent + ":" + path]) === before.trimEnd(),
      "The incident differs from this Git base. Use the local review or rehearse with the checked-in configuration.",
    );
    const content = readFileSync(join(work, "after", name), "utf8").replaceAll(
      "\r\n",
      "\n",
    );
    const blob = git(["hash-object", "-w", "--stdin"], content);
    git(
      ["update-index", "--add", "--cacheinfo", "100644," + blob + "," + path],
      undefined,
      index,
    );
  }
  const tree = git(["write-tree"], undefined, index);
  // Never overwrite or move an existing branch.
  const ref = "refs/heads/" + branch;
  let commit = git(["branch", "--list", branch]) ? git(["rev-parse", ref]) : "";
  if (!commit) {
    commit = git([
      "commit-tree",
      tree,
      "-p",
      parent,
      "-m",
      "Restore the verified booking window and prevent early expiry (" +
        incident +
        ")",
    ]);
    git(["update-ref", ref, commit, "0".repeat(40)]);
  }
  check(
    git(["rev-parse", commit + "^{tree}"]) === tree &&
      git(["rev-parse", commit + "^"]) === parent,
    "Review branch has moved.",
  );
  const changes = git(["diff", "--name-only", parent, commit]).split("\n");
  check(
    changes.length === 2 &&
      paths.every((name) => changes.includes("lab/ticketing/release/" + name)),
    "Unexpected review scope.",
  );
  const description = [
    "Local Night Shift rehearsal · " + incident,
    "The " +
      review.fixture.original +
      "s reservation expired during confirmation. The proposed release restores the verified window for future holds and rejects durations below the booking policy. Existing seat assignments are preserved.",
    "Release inputs " +
      review.base +
      " → " +
      review.head +
      ". Source proposal from " +
      (review.origin.startsWith("Gemini")
        ? "Gemini with constrained output"
        : "the offline rule") +
      ". Independent verification passed in isolated inventory.",
    "Before and after checks at " +
      commit +
      "\n\n" +
      review.green
        .map(
          (t, i) =>
            "- " +
            t.name +
            " · " +
            (review.red[i].pass ? "pass" : "fail") +
            " → " +
            (t.pass ? "pass" : "fail"),
        )
        .join("\n"),
    "Rehearsal only. Leave this draft unmerged. Local deployment requires a separate operator approval.",
  ].join("\n\n");
  writeFileSync(join(work, "review.md"), description + "\n");
  console.log(branch + " → " + base + " · " + commit);
  if (!process.argv.includes("--publish")) {
    console.log("Local review only. " + join(work, "review.md"));
    return;
  }
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  check(token, "A GitHub API token is required only for --publish.");
  check(
    git(["remote", "get-url", "--push", "origin"]).replace(/\.git$/, "") ===
      "https://github.com/" + repo,
    "Unexpected Git remote.",
  );
  check(
    git(["ls-remote", "origin", "refs/heads/" + base]).split(/\s/)[0] ===
      parent,
    "Remote base changed. Recheck the review.",
  );
  git(["push", "origin", ref + ":" + ref]);
  const api = "https://api.github.com/repos/" + repo + "/pulls";
  async function request(path: string, body?: unknown) {
    const res = await fetch(api + path, {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: "Bearer " + token,
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    check(
      res.ok,
      "GitHub review request failed with HTTP " +
        res.status +
        ". Check repository permissions.",
    );
    return res.json();
  }
  const existing = await request(
    "?state=open&head=" +
      encodeURIComponent("stuthir26-cmyk:" + branch) +
      "&base=" +
      encodeURIComponent(base),
  );
  const pr =
    existing[0] ??
    (await request("", {
      title: "[Rehearsal] Prevent early ticket expiry · " + incident,
      head: branch,
      base,
      draft: true,
      body: description,
    }));
  check(
    pr.draft &&
      pr.base?.ref === base &&
      pr.head?.sha === commit &&
      pr.base?.sha === parent,
    "Verify the draft and both revisions on GitHub.",
  );
  const link = join(home, "ticket-review-link.json");
  if (existsSync(link)) console.log("Refreshing local review link.");
  writeFileSync(
    link,
    JSON.stringify({
      head: review.head,
      base: review.base,
      run: s.run,
      number: pr.number,
    }),
  );
  console.log(pr.html_url);
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
