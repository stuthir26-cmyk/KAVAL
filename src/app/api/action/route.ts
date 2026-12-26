import { appendAudit, loadInvestigation } from "@/lib/store";
import { approvalToken, checkPolicy, isProposed } from "@/lib/actions";
import type { ProposedAction } from "@/lib/types";
import { signedIn } from "@/lib/live/http";
import { personFromRequest } from "@/lib/live/auth";

// Approve or block the proposed runbook step. Approval returns a token that the
// apply endpoint requires; nothing runs here.
export async function POST(req: Request) {
  const b = await req.json().catch(() => null);
  const action: ProposedAction | undefined = b?.action;
  if (!b?.investigation_id || !action?.apply_command || !["approve", "block"].includes(b.decision)) {
    return Response.json({ error: "Need investigation_id, action and decision (approve or block)." }, { status: 400 });
  }
  // Only the action Kaval itself proposed for a known investigation can be approved.
  // Checked by signature, not by memory: on Vercel the approve request can land on a
  // different server instance from the one that ran the investigation.
  const stored = (await loadInvestigation(b.investigation_id))?.action;
  const proposed = stored
    ? stored.id === action.id && stored.apply_command === action.apply_command
    : isProposed(b.investigation_id, action);
  if (!proposed) {
    return Response.json({ error: "Action does not match the one Kaval proposed for this investigation." }, { status: 409 });
  }
  // Live mode: only signed-in approvers, and the name comes from the sign-in.
  let actor = personFromRequest(req)?.name ?? String(b.actor ?? "on-call engineer").slice(0, 60);
  if (process.env.KAVAL_LIVE === "true") {
    const s = signedIn(req, "approver");
    if ("error" in s) return s.error;
    actor = s.person.name;
  }
  if (b.decision === "block") {
    const entry = await appendAudit({ investigation_id: b.investigation_id, actor, kind: "action", decision: "block", detail: `Blocked: ${action.apply_command}. ${String(b.note ?? "").slice(0, 300)}`.trim() });
    return Response.json({ entry });
  }
  const policy = checkPolicy(action.apply_command);
  if (!policy.ok) {
    const entry = await appendAudit({ investigation_id: b.investigation_id, actor: "policy", kind: "action", decision: "apply_refused", detail: `${policy.reason}: ${action.apply_command}` });
    return Response.json({ error: policy.reason, entry }, { status: 403 });
  }
  const entry = await appendAudit({ investigation_id: b.investigation_id, actor, kind: "action", decision: "approve", detail: `Approved: ${action.apply_command}` });
  return Response.json({ entry, token: approvalToken(b.investigation_id, action.id, action.apply_command) });
}
