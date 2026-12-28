import { appendAudit, loadInvestigation, readAudit } from "@/lib/store";
import { personFromRequest } from "@/lib/live/auth";
import { buildPostmortemDraft } from "@/lib/postmortem";
import type { AuditEntry, Verdict } from "@/lib/types";

export async function POST(req: Request) {
  const me = personFromRequest(req);
  if (process.env.KAVAL_LIVE === "true" && !me) {
    return Response.json({ error: "Sign in to review a live postmortem." }, { status: 401 });
  }
  const b = await req.json().catch(() => null);
  if (!b?.investigation_id && !b?.verdict) {
    return Response.json({ error: "Need investigation_id or verdict." }, { status: 400 });
  }

  if (b.save_audit) {
    const edits = Math.max(0, Number(b.edits_count ?? 0) || 0);
    const entry = await appendAudit({
      investigation_id: String(b.investigation_id ?? b.verdict?.investigation_id ?? "unknown"),
      actor: me?.name ?? String(b.actor ?? "on-call engineer").slice(0, 60),
      kind: "diagnosis",
      decision: "confirm",
      detail: `Postmortem draft reviewed (${edits} edit${edits === 1 ? "" : "s"}).`,
      scenario_id: b.scenario_id ? String(b.scenario_id).slice(0, 40) : undefined,
    });
    return Response.json({ entry });
  }

  const verdict: Verdict | undefined = b.verdict ?? (await loadInvestigation(String(b.investigation_id)));
  if (!verdict) {
    return Response.json({ error: "Investigation not found." }, { status: 404 });
  }

  // The browser sends the audit entries it holds, because a serverless instance may not have them.
  const sent = Array.isArray(b.audit) ? (b.audit as AuditEntry[]).slice(0, 200) : [];
  const draft = buildPostmortemDraft(verdict, sent.length ? sent : await readAudit(200), {
    scenarioTitle: typeof b.scenario_title === "string" ? b.scenario_title : undefined,
    diagnosis: b.diagnosis,
  });

  return Response.json({ draft });
}
