import { shipBadRelease } from "@/lib/atlas/atlas";
import { opsDenied } from "../_auth";

export async function POST(req: Request) {
  const no = opsDenied(req);
  if (no) return no;
  const b = (await req.json().catch(() => ({}))) as { by?: string };
  return Response.json(await shipBadRelease(String(b.by ?? "Atlas CI").slice(0, 60)));
}
