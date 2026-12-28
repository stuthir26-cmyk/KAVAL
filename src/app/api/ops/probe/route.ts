import { probeAndAlert } from "@/lib/atlas/monitor";
import { drainOutbox } from "@/lib/atlas/send";
import { opsDenied } from "../_auth";

export async function POST(req: Request) {
  const no = opsDenied(req);
  if (no) return no;
  const check = await probeAndAlert();
  return Response.json({ check, events: await drainOutbox() });
}
