import { approvalToken, checkPolicy } from "@/lib/actions";
import { formatSlackApprovalCard, postSlackCard } from "@/lib/slack";
import { appendAudit, getInvestigation } from "@/lib/store";
import type { ProposedAction, Verdict } from "@/lib/types";

export async function POST(req: Request) {
  const b = await req.json().catch(() => null);
  if (!b) return Response.json({ error: "Request body must be JSON." }, { status: 400 });

  // Interactive Slack Approve / Block callback (still enforced by allowlist + HMAC token)
  if (b.decision === "approve" || b.decision === "block") {
    const action: ProposedAction | undefined = b.action;
    if (!b.investigation_id || !action?.apply_command) {
      return Response.json({ error: "Need investigation_id and action." }, { status: 400 });
    }
    const actor = String(b.actor ?? "slack reviewer").slice(0, 60);
    if (b.decision === "block") {
      const entry = await appendAudit({
        investigation_id: String(b.investigation_id),
        actor,
        kind: "action",
        decision: "block",
        detail: `Blocked via Slack: ${action.apply_command}`,
      });
      return Response.json({ entry });
    }
    const policy = checkPolicy(action.apply_command);
    if (!policy.ok) {
      const entry = await appendAudit({
        investigation_id: String(b.investigation_id),
        actor: "policy",
        kind: "action",
        decision: "apply_refused",
        detail: `${policy.reason}: ${action.apply_command}`,
      });
      return Response.json({ error: policy.reason, entry }, { status: 403 });
    }
    const entry = await appendAudit({
      investigation_id: String(b.investigation_id),
      actor,
      kind: "action",
      decision: "approve",
      detail: `Approved via Slack: ${action.apply_command}`,
    });
    return Response.json({
      entry,
      token: approvalToken(String(b.investigation_id), action.id, action.apply_command),
    });
  }

  const verdict: Verdict | undefined =
    b.verdict ?? (b.investigation_id ? getInvestigation(String(b.investigation_id)) : undefined);
  if (!verdict) {
    return Response.json({ error: "Need investigation_id or verdict." }, { status: 400 });
  }

  const card = formatSlackApprovalCard(verdict);
  const webhook = process.env.SLACK_WEBHOOK_URL;
  if (b.post && webhook) {
    try {
      await postSlackCard(webhook, card);
      return Response.json({ card, posted: true });
    } catch (e) {
      return Response.json({ card, posted: false, error: (e as Error).message }, { status: 502 });
    }
  }

  return Response.json({ card, posted: false });
}
