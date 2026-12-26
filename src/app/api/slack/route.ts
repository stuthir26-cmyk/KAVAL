import { formatSlackApprovalCard, postSlackCard } from "@/lib/slack";
import { loadInvestigation } from "@/lib/store";
import type { Verdict } from "@/lib/types";

export async function POST(req: Request) {
  const b = await req.json().catch(() => null);
  if (!b) return Response.json({ error: "Request body must be JSON." }, { status: 400 });

  // Approvals from Slack are switched off: the callback could not prove who clicked or
  // that Kaval proposed the action. Slack gets the alert card; approval stays on the web page.
  if (b.decision === "approve" || b.decision === "block") {
    return Response.json({ error: "Approving from Slack is switched off. Open the incident in Kaval and approve there." }, { status: 410 });
  }

  const verdict: Verdict | undefined =
    b.verdict ?? (b.investigation_id ? (await loadInvestigation(String(b.investigation_id))) : undefined);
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
