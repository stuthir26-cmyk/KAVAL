import { connection } from "next/server";
import { approveIncident, blockIncident, closeIncident, getIncident, loadIncidents, undoKavalFix } from "@/lib/live/incidents";
import { signedIn } from "@/lib/live/http";
import { loadDoc, loadInvestigation } from "@/lib/store";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Ctx) {
  await connection();
  const s = signedIn(req);
  if ("error" in s) return s.error;
  const { id } = await params;
  await loadIncidents();
  const incident = getIncident(id);
  if (!incident) return Response.json({ error: "No such incident." }, { status: 404 });
  const verdict = incident.investigation_id ? await loadInvestigation(incident.investigation_id) : undefined;
  const telemetry = new URL(req.url).searchParams.get("telemetry") === "1" ? await loadDoc(`telemetry:${id}`) : undefined;
  return Response.json({ incident, verdict: verdict ?? null, ...(telemetry !== undefined ? { telemetry } : {}) });
}

// { do: "approve" | "block" | "undo" | "close", note? }. Approvers only; the name comes
// from the sign-in, never from the request body.
export async function POST(req: Request, { params }: Ctx) {
  const s = signedIn(req, "approver");
  if ("error" in s) return s.error;
  const { id } = await params;
  const b = (await req.json().catch(() => ({}))) as { do?: string; note?: string };
  const by = s.person.name;
  const r =
    b.do === "approve"
      ? await approveIncident(id, by)
      : b.do === "block"
        ? await blockIncident(id, by, String(b.note ?? "").slice(0, 300))
        : b.do === "undo"
          ? await undoKavalFix(id, by)
          : b.do === "close"
            ? await closeIncident(id, by)
            : { ok: false as const, status: 400, error: "do must be approve, block, undo or close." };
  return r.ok ? Response.json({ incident: r.incident }) : Response.json({ error: r.error, incident: r.incident }, { status: r.status });
}
