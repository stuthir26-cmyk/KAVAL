import { shipBad } from "@/lib/atlas/client";
import { decide, prevent, retryBad, reset } from "@/lib/atlas/oncall";
import { signedIn } from "@/lib/live/http";

export const maxDuration = 60;

// Every change goes through here and needs a signed-in approver.
export async function POST(req: Request) {
  const s = signedIn(req, "approver");
  if ("error" in s) return s.error;
  const b = (await req.json().catch(() => ({}))) as { action?: string; incident_id?: string };
  const who = s.person;
  switch (b.action) {
    case "ship_bad": {
      const r = await shipBad(who.name);
      return Response.json(r);
    }
    case "approve":
    case "block":
    case "reopen": {
      const r = await decide(String(b.incident_id), who, b.action);
      return Response.json(r, { status: r.ok ? 200 : 409 });
    }
    case "prevent": {
      const r = await prevent(String(b.incident_id), who);
      return Response.json(r, { status: r.ok ? 200 : 409 });
    }
    case "retry_bad": {
      const r = await retryBad(String(b.incident_id), who);
      return Response.json(r, { status: r.ok ? 200 : 409 });
    }
    case "reset":
      await reset();
      return Response.json({ ok: true });
  }
  return Response.json({ error: "Unknown action." }, { status: 400 });
}
