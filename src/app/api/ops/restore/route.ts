import { restoreRoute, opsToken } from "@/lib/atlas/atlas";
import { opsDenied } from "../_auth";

export async function POST(req: Request) {
  const no = opsDenied(req);
  if (no) return no;
  const b = (await req.json().catch(() => ({}))) as { expect_release?: string; approved_by?: string };
  return Response.json(await restoreRoute(opsToken(), String(b.expect_release ?? ""), String(b.approved_by ?? "an approver").slice(0, 60)));
}
