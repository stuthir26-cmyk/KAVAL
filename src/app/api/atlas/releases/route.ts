import { connection } from "next/server";
import { current, releases, blockedReleases, checks, shipBadRelease } from "@/lib/atlas/atlas";
import { probeAndAlert } from "@/lib/atlas/monitor";

// Atlas's own release page (the Atlas team, not Kaval, ships releases).
// If ATLAS_TEAM_CODE is set, shipping needs that code.
export async function GET() {
  await connection();
  await probeAndAlert().catch(() => {});
  const [rel, list, blocked, last] = await Promise.all([current(), releases(), blockedReleases(), checks(40)]);
  const firstBad = last.findIndex((c) => c.checkout.status !== 200);
  return Response.json({ release: rel, releases: list.slice(0, 8), blocked: blocked.slice(0, 3), healthy_run: firstBad < 0 ? last.length : firstBad, code_required: Boolean(process.env.ATLAS_TEAM_CODE) });
}

export async function POST(req: Request) {
  const b = (await req.json().catch(() => ({}))) as { code?: string };
  const need = process.env.ATLAS_TEAM_CODE;
  if (need && b.code !== need) return Response.json({ ok: false, reason: "Wrong team code." }, { status: 403 });
  return Response.json(await shipBadRelease("Atlas team"));
}
