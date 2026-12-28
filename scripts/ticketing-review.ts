// Produce a local review packet without changing the working tree, Git refs or remotes.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, home } from "../lab/shared";
import { diagnosed, incidentFor, verified } from "../lab/ticketing/contract";
import { validated } from "../lab/ticketing/correction";
import type { Snapshot } from "../lab/ticketing/server";

async function main() {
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
  const output = join(home, "ticket-reviews", s.run, review.head, "review.md");
  const report = [
    "# Night Shift rehearsal " + incident,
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
    "## Before and after checks\n\n" +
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
    "~~~diff\n" + review.diff + "\n~~~",
    "This local review leaves GitHub and all branches unchanged. The local release requires a separate approval.",
  ].join("\n\n");
  writeFileSync(output, report + "\n");
  console.log("Saved local review " + output);
  if (process.argv.includes("--publish"))
    console.log("Publishing is disabled in the single-branch workflow.");
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
