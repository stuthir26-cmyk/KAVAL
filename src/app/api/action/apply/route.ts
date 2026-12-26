import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { appendAudit, loadInvestigation } from "@/lib/store";
import { checkPolicy, isProposed, verifyApproval } from "@/lib/actions";
import type { ProposedAction } from "@/lib/types";
import { signedIn } from "@/lib/live/http";

const run = promisify(execFile);

// Applies an approved action. Requires the approval token and passes the policy check.
// Real execution only when KAVAL_ALLOW_APPLY=true on a local machine with kubectl;
// otherwise (replay mode, Vercel) it is a labelled simulation and changes nothing.
export async function POST(req: Request) {
  const b = await req.json().catch(() => null);
  const action: ProposedAction | undefined = b?.action;
  if (!b?.investigation_id || !action?.apply_command) return Response.json({ error: "Need investigation_id and action." }, { status: 400 });
  if (process.env.KAVAL_LIVE === "true") {
    const s = signedIn(req, "approver");
    if ("error" in s) return s.error;
  }

  if (!verifyApproval(b.investigation_id, action.id, action.apply_command, b.token)) {
    await appendAudit({ investigation_id: b.investigation_id, actor: "policy", kind: "action", decision: "apply_refused", detail: `No valid approval for: ${action.apply_command}` });
    return Response.json({ error: "Refused: this action has not been approved by an engineer." }, { status: 403 });
  }
  const stored = (await loadInvestigation(b.investigation_id))?.action;
  const proposed = stored
    ? stored.id === action.id && stored.apply_command === action.apply_command
    : isProposed(b.investigation_id, action);
  if (!proposed) {
    await appendAudit({ investigation_id: b.investigation_id, actor: "policy", kind: "action", decision: "apply_refused", detail: `Not the action Kaval proposed: ${action.apply_command}` });
    return Response.json({ error: "Refused: this is not the action Kaval proposed for this investigation. Run it again." }, { status: 409 });
  }
  const policy = checkPolicy(action.apply_command);
  if (!policy.ok) {
    await appendAudit({ investigation_id: b.investigation_id, actor: "policy", kind: "action", decision: "apply_refused", detail: `${policy.reason}: ${action.apply_command}` });
    return Response.json({ error: policy.reason }, { status: 403 });
  }

  const live = process.env.KAVAL_ALLOW_APPLY === "true" && !process.env.VERCEL;
  if (!live) {
    const entry = await appendAudit({ investigation_id: b.investigation_id, actor: "kaval", kind: "action", decision: "approve", detail: `Simulated run (replay mode, nothing changed): ${action.apply_command}` });
    return Response.json({
      entry,
      simulated: true,
      output: `Replay mode: nothing was changed. On a live cluster Kaval would first run:\n  ${action.command}\nthen, after this approval:\n  ${action.apply_command}`,
    });
  }
  const args = action.apply_command.split(" ").slice(1); // policy guarantees a plain kubectl command, no shell
  try {
    const dry = await run("kubectl", [...args, "--dry-run=server", "-o", "yaml"], { timeout: 20000 });
    const real = await run("kubectl", args, { timeout: 20000 });
    await appendAudit({ investigation_id: b.investigation_id, actor: "kaval", kind: "action", decision: "approve", detail: `Applied after approval: ${action.apply_command}` });
    return Response.json({ simulated: false, output: `${dry.stdout.slice(0, 2000)}\n---\n${real.stdout}` });
  } catch (e) {
    return Response.json({ error: `kubectl failed: ${(e as Error).message.slice(0, 400)}` }, { status: 500 });
  }
}
