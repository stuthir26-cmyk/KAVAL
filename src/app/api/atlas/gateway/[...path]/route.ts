import { gateway } from "@/lib/atlas/atlas";

// The fictional payment gateway, reachable over HTTP too. Test mode only: nothing is charged.
export async function POST(_req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const path = "/" + (await params).path.join("/");
  const r = await gateway(path);
  return Response.json(r.status === 200 ? { ok: true, test_mode: true } : { error: `No such route: POST ${path}` }, { status: r.status });
}
