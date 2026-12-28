import { personFromRequest } from "@/lib/live/auth";
import { appendAudit } from "@/lib/store";

// The engineer confirms, corrects or rejects the diagnosis. Every decision is audited.
export async function POST(req: Request) {
  if (process.env.KAVAL_LIVE === "true" && !personFromRequest(req)) {
    return Response.json({ error: "Sign in to record a live decision." }, { status: 401 });
  }
  const b = await req.json().catch(() => null);
  if (!b?.investigation_id || !["confirm", "correct", "reject"].includes(b.decision)) {
    return Response.json({ error: "Need investigation_id and decision (confirm, correct or reject)." }, { status: 400 });
  }
  if (b.decision === "correct" && !/^[a-z0-9][a-z0-9-]{0,62}$/.test(String(b.corrected_service ?? ""))) {
    return Response.json({ error: "A correction needs the service you believe is at fault." }, { status: 400 });
  }
  const note = String(b.note ?? "").slice(0, 500);
  const detail =
    b.decision === "correct"
      ? `Corrected to ${b.corrected_service}${b.top ? ` (Kaval said ${b.top})` : ""}. ${note}`
      : b.decision === "confirm"
        ? `Confirmed ${b.top ?? "diagnosis"}. ${note}`
        : `Rejected ${b.top ?? "diagnosis"}. ${note}`;
  const entry = await appendAudit({ investigation_id: b.investigation_id, actor: personFromRequest(req)?.name ?? String(b.actor ?? "on-call engineer").slice(0, 60), kind: "diagnosis", decision: b.decision, detail: detail.trim(), service: b.decision === "correct" ? b.corrected_service : b.decision === "confirm" ? b.top : undefined, scenario_id: b.scenario_id ? String(b.scenario_id).slice(0, 40) : undefined });
  return Response.json(entry);
}
