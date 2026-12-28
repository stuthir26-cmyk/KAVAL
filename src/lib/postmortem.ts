// Stretch (Direction 5): Drafts a cited Markdown postmortem from a verdict and
// the audit log. Unverified claims are flagged and never silently promoted.

import type { AuditEntry, Verdict } from "./types";

export interface PostmortemOptions {
  scenarioTitle?: string;
  timeline?: { time: string; actor: string; text: string }[];
  diagnosis?: { decision: "confirm" | "correct" | "reject"; service?: string };
}

export function buildPostmortemDraft(
  v: Verdict,
  audit: AuditEntry[] = [],
  opts: PostmortemOptions = {},
): string {
  const relatedAudit = audit
    .filter((a) => a.investigation_id === v.investigation_id)
    .slice()
    .reverse();

  const headerTitle = opts.scenarioTitle
    ? `${v.scenario_id ? `${v.scenario_id}: ` : ""}${opts.scenarioTitle}`
    : v.scenario_id ?? v.investigation_id;

  const diagnosedService =
    opts.diagnosis?.decision === "correct" && opts.diagnosis.service
      ? opts.diagnosis.service
      : v.top?.service ?? "Unconfirmed";

  const statusLine = opts.diagnosis
    ? `Draft — engineer ${opts.diagnosis.decision}ed (${diagnosedService}); requires final review`
    : "Draft — not yet confirmed by an engineer";

  const verifiedClaims = v.claims.filter((c) => c.verified);
  const unverifiedClaims = v.claims.filter((c) => !c.verified);
  const ruledOut = v.hypotheses.filter((h) => h.status === "ruled_out");

  const lines: string[] = [
    `# Postmortem Draft: ${headerTitle}`,
    ``,
    `- **Status:** ${statusLine}`,
    `- **Suspected root cause:** \`${diagnosedService}\`${v.top ? ` (${v.top.cause_type.replace("_", " ")})` : ""}`,
    `- **Investigation mode:** ${v.mode}${v.model ? ` (${v.model})` : ""} · Confidence ${Math.round(v.confidence * 100)}%`,
    `- **Window:** ${v.created_at}`,
    ``,
    `## Summary`,
    v.top?.summary ?? "No single root cause survived falsification testing.",
    ``,
    `## Cited Evidence`,
  ];

  if (verifiedClaims.length) {
    for (const c of verifiedClaims) {
      lines.push(`- ${c.text} [${c.evidence_ids.join(", ")}]`);
    }
  } else {
    lines.push(`- No claims passed the citation lock.`);
  }

  if (unverifiedClaims.length) {
    lines.push(``);
    lines.push(`### Unverified Claims (Do Not Publish Without Checking)`);
    for (const c of unverifiedClaims) {
      lines.push(`- [UNVERIFIED] ${c.text} (${c.problem ?? "citation check failed"})`);
    }
  }

  lines.push(``);
  lines.push(`## Hypotheses Ruled Out`);
  if (ruledOut.length) {
    for (const h of ruledOut) {
      lines.push(`- \`${h.service}\` (${h.cause_type.replace("_", " ")}): ${h.ruled_out_reason ?? "failed falsification test"}`);
    }
  } else {
    lines.push(`- None ruled out.`);
  }

  lines.push(``);
  lines.push(`## Remediation & Audit Timeline`);
  if (v.action) {
    lines.push(`- **Proposed step:** ${v.action.title} (\`${v.action.apply_command}\`, risk: ${v.action.risk})`);
  } else {
    lines.push(`- **Proposed step:** None on allowlist.`);
  }
  if (opts.timeline?.length) {
    for (const n of opts.timeline) {
      lines.push("- " + n.time + " · " + n.actor + " · " + n.text.replace(/[\r\n]+/g, " "));
    }
  } else if (relatedAudit.length) {
    for (const entry of relatedAudit) {
      lines.push(`- \`${entry.ts}\` — **${entry.decision}** (${entry.actor}): ${entry.detail}`);
    }
  } else {
    lines.push(`- No engineer actions recorded in the audit log yet.`);
  }

  if (v.uncertainty.length || v.confidence_notes.length) {
    lines.push(``);
    lines.push(`## Open Uncertainties`);
    for (const u of [...v.uncertainty, ...v.confidence_notes]) {
      lines.push(`- ${u}`);
    }
  }

  return lines.join("\n") + "\n";
}
