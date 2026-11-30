import { appendAudit, getInvestigation } from "@/lib/store";
import { approvalToken, checkPolicy } from "@/lib/actions";
import type { ProposedAction } from "@/lib/types";

// Approve or block the proposed runbook step. Approval returns a token that the
// apply endpoint requires; nothing runs here.
export async function POST(req: Request) {
  const b = await req.json().catch(() => null);
  const action: ProposedAction | undefined = b?.action;
  if (!b?.investigation_id || !action?.apply_command || !["approve", "block"].includes(b.decision)) {
    return Response.json({ error: "Need investigation_id, action and decision (approve or block)." }, { status: 400 });
  }
  // Only the action Kaval itself proposed for a known investigation can be approved.
  const stored = getInvestigation(b.investigation_id);
  if (!stored) return Response.json({ error: "Investigation not found on this server (it may have restarted). Run the investigation again." }, { status: 404 });
  if (!stored.action) return Response.json({ error: "This investigation has no proposed action to approve." }, { status: 409 });
  if (stored.action.id !== action.id || stored.action.apply_command !== action.apply_command) {
    return Response.json({ error: "Action does not match the one Kaval proposed for this investigation." }, { status: 409 });
  }
  const actor = String(b.actor ?? "on-call engineer").slice(0, 60);
  if (b.decision === "block") {
    const entry = appendAudit({ investigation_id: b.investigation_id, actor, kind: "action", decision: "block", detail: `Blocked: ${action.apply_command}. ${String(b.note ?? "").slice(0, 300)}`.trim() });
    return Response.json({ entry });
  }
  const policy = checkPolicy(action.apply_command);
  if (!policy.ok) {
    const entry = appendAudit({ investigation_id: b.investigation_id, actor: "policy", kind: "action", decision: "apply_refused", detail: `${policy.reason}: ${action.apply_command}` });
    return Response.json({ error: policy.reason, entry }, { status: 403 });
  }
  const entry = appendAudit({ investigation_id: b.investigation_id, actor, kind: "action", decision: "approve", detail: `Approved: ${action.apply_command}` });
  return Response.json({ entry, token: approvalToken(b.investigation_id, action.id, action.apply_command) });
}
