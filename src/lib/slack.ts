// Stretch (P2): Formats a Slack Block Kit approval card for a Kaval verdict.
// Approve/Block interactions still pass through checkPolicy() and HMAC tokens.

import type { Verdict } from "./types";

export interface SlackCard {
  text: string;
  blocks: Record<string, unknown>[];
}

export function formatSlackApprovalCard(v: Verdict): SlackCard {
  const pct = Math.round(v.confidence * 100);
  const validPct = v.claims.length
    ? `${Math.round(v.stats.citation_validity * 100)}% (${v.claims.filter((c) => c.verified).length}/${v.claims.length})`
    : "n/a";
  const topLine = v.top
    ? `*${v.top.service}* (${v.top.cause_type.replace("_", " ")}) — ${v.top.summary}`
    : "No hypothesis survived falsification testing.";

  const blocks: Record<string, unknown>[] = [
    {
      type: "header",
      text: {
        type: "plain_text",
        text: `Kaval Investigation${v.scenario_id ? ` · ${v.scenario_id}` : ""}`,
      },
    },
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: `*Suspected cause (not yet confirmed):*\n${topLine}`,
      },
    },
    {
      type: "section",
      fields: [
        { type: "mrkdwn", text: `*Confidence:*\n${pct}%` },
        { type: "mrkdwn", text: `*Citations valid:*\n${validPct}` },
        { type: "mrkdwn", text: `*Alerts collapsed:*\n${v.stats.alerts_in} -> ${v.stats.incidents_out}` },
        { type: "mrkdwn", text: `*Mode:*\n${v.mode}` },
      ],
    },
  ];

  if (v.action) {
    const payload = JSON.stringify({
      investigation_id: v.investigation_id,
      action: v.action,
    });
    blocks.push(
      {
        type: "section",
        text: {
          type: "mrkdwn",
          text: `*Proposed fix (${v.action.risk} risk, reversible):* ${v.action.title}\n\`\`\`${v.action.command}\n${v.action.diff}\`\`\``,
        },
      },
      {
        type: "actions",
        elements: [
          {
            type: "button",
            text: { type: "plain_text", text: "Approve dry-run fix" },
            style: "primary",
            action_id: "kaval_approve",
            value: payload,
          },
          {
            type: "button",
            text: { type: "plain_text", text: "Block" },
            style: "danger",
            action_id: "kaval_block",
            value: payload,
          },
        ],
      },
    );
  }

  return {
    text: `Kaval: ${v.top ? `${v.top.service} (${pct}% confidence)` : "No verdict"}`,
    blocks,
  };
}

export async function postSlackCard(webhookUrl: string, card: SlackCard): Promise<void> {
  const res = await fetch(webhookUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(card),
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`Slack webhook returned HTTP ${res.status}`);
}
