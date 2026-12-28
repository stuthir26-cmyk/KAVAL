import { services, rotateKey } from "@/lib/atlas/oncall";
import { signedIn } from "@/lib/live/http";


export async function GET(req: Request) {
  const s = signedIn(req);
  if ("error" in s) return s.error;
  const list = await services();
  const show = s.person.role === "approver";
  return Response.json({ services: list.map((x) => ({ ...x, integration_key: show ? x.integration_key : `${x.integration_key.slice(0, 4)}…` })) });
}

export async function POST(req: Request) {
  const s = signedIn(req, "approver");
  if ("error" in s) return s.error;
  const b = (await req.json().catch(() => ({}))) as { service_id?: string };
  const svc = await rotateKey(String(b.service_id));
  return svc ? Response.json({ service: svc }) : Response.json({ error: "No such service." }, { status: 404 });
}
