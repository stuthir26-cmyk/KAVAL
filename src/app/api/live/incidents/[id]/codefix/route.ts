import { connection } from "next/server";
import { codeFixOn, getCodeFix, shipCodeFix } from "@/lib/live/codefix";
import { signedIn } from "@/lib/live/http";
import { currentErrorRate, getIncident, loadIncidents } from "@/lib/live/incidents";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Ctx) {
  await connection();
  const s = signedIn(req);
  if ("error" in s) return s.error;
  if (!codeFixOn()) return Response.json({ fix: null });
  return Response.json({ fix: await getCodeFix((await params).id) });
}

// Ships the patch that passed the checks. Approvers only, and only after the outage itself is
// over: the undo stops the damage first, then the corrected release goes out.
export async function POST(req: Request, { params }: Ctx) {
  const s = signedIn(req, "approver");
  if ("error" in s) return s.error;
  if (!codeFixOn()) return Response.json({ error: "Code fixes are off." }, { status: 503 });
  const { id } = await params;
  await loadIncidents();
  const inc = getIncident(id);
  if (!inc) return Response.json({ error: "No such incident." }, { status: 404 });
  if (inc.state !== "recovered" && inc.state !== "closed") return Response.json({ error: "Stop the damage first: approve the undo and wait for Recovered. Then ship the corrected release." }, { status: 409 });
  const r = await shipCodeFix(id, s.person.name, currentErrorRate);
  return r.ok ? Response.json({ fix: r.fix }) : Response.json({ error: r.error }, { status: r.status });
}
