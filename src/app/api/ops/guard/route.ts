import { enableReleaseCheck, opsToken } from "@/lib/atlas/atlas";
import { opsDenied } from "../_auth";

export async function POST(req: Request) {
  const no = opsDenied(req);
  if (no) return no;
  const b = (await req.json().catch(() => ({}))) as { approved_by?: string };
  return Response.json({ release: await enableReleaseCheck(opsToken(), String(b.approved_by ?? "an approver").slice(0, 60)) });
}
