import { tokenOk } from "@/lib/atlas/atlas";

/** Atlas's ops API accepts only Kaval's ops token. */
export function opsDenied(req: Request): Response | null {
  const t = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  return t && tokenOk(t) ? null : Response.json({ error: "Atlas ops API: invalid token." }, { status: 401 });
}
