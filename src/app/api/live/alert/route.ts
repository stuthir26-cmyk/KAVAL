import { timingSafeEqual } from "node:crypto";
import { receiveAlerts, startLiveLoop } from "@/lib/live/incidents";

// Alertmanager webhook. Checks the shared secret, then opens an incident or folds the
// alert into the one already open. Kaval starts investigating by itself.
export async function POST(req: Request) {
  const expected = process.env.KAVAL_WEBHOOK_TOKEN;
  if (process.env.KAVAL_LIVE !== "true" || !expected) {
    return Response.json({ error: "Live alerts are off (set KAVAL_LIVE=true and KAVAL_WEBHOOK_TOKEN)." }, { status: 503 });
  }
  const got = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const a = Buffer.from(got);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return Response.json({ error: "Wrong or missing webhook secret." }, { status: 401 });
  const body = await req.json().catch(() => null);
  if (!body || !Array.isArray(body.alerts)) return Response.json({ error: "Expected an Alertmanager webhook body." }, { status: 400 });
  await startLiveLoop();
  const { incident, folded } = await receiveAlerts(body);
  return Response.json({ incident: incident?.id ?? null, folded });
}
