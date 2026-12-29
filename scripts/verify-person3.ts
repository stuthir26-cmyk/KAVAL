/*
 * Verification for Person 3 deliverables:
 *  - buildPostmortemDraft() with verified claims, unverified flagging & audit timeline
 *  - formatSlackApprovalCard() Block Kit output
 *
 * Run: ./node_modules/.bin/tsx scripts/verify-person3.ts
 */
import assert from "node:assert/strict";
import { SCENARIOS } from "../src/fixtures";
import { investigate } from "../src/lib/investigate";
import { buildPostmortemDraft } from "../src/lib/postmortem";
import { formatSlackApprovalCard } from "../src/lib/slack";

(async () => {
  // Postmortem draft + Slack Block Kit card
  const s01 = SCENARIOS.find((s) => s.id === "S01")!;
  const verdict = await investigate(structuredClone(s01.telemetry), { scenarioId: "S01", useGemini: false });
  verdict.claims.push({
    text: "Unverified synthetic claim check",
    evidence_ids: ["E-999"],
    verified: false,
    problem: "Cites missing evidence.",
  });

  const draft = buildPostmortemDraft(
    verdict,
    [
      {
        ts: "2026-11-30T10:00:00Z",
        investigation_id: verdict.investigation_id,
        actor: "on-call engineer",
        kind: "diagnosis",
        decision: "confirm",
        detail: "Confirmed cartservice.",
        service: "cartservice",
      },
    ],
    { scenarioTitle: s01.title, diagnosis: { decision: "confirm", service: "cartservice" } },
  );
  assert(draft.includes("# Postmortem Draft: S01:"), "expected postmortem header");
  assert(draft.includes("[UNVERIFIED] Unverified synthetic claim check"), "expected unverified flag");
  assert(draft.includes("Confirmed cartservice."), "expected audit timeline entry");

  const card = formatSlackApprovalCard(verdict);
  assert(card.blocks.length >= 3, "expected Slack Block Kit blocks");
  assert(JSON.stringify(card).includes("kaval_approve"), "expected Approve action button");

  console.log("OK: Postmortem draft and Slack Block Kit card passed.");
})();
