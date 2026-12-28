import { resetAtlas } from "@/lib/atlas/atlas";
import { opsDenied } from "../_auth";

export async function POST(req: Request) {
  const no = opsDenied(req);
  if (no) return no;
  await resetAtlas();
  return Response.json({ ok: true });
}
