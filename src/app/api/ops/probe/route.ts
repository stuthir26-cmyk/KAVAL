import { probeAndAlert } from "@/lib/atlas/monitor";
import { opsDenied } from "../_auth";

export async function POST(req: Request) {
  const no = opsDenied(req);
  if (no) return no;
  return Response.json({ check: await probeAndAlert() });
}
