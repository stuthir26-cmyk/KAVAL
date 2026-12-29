import { connection } from "next/server";
import { liveModeProblem } from "@/lib/actions";
import { personFromRequest } from "@/lib/live/auth";
import { company } from "@/lib/live/company";
import { loadIncidents, startLiveLoop } from "@/lib/live/incidents";
import { watcherStatus } from "@/lib/live/watcher";

// Live incidents for the Live view. Polled every 2 s (the free tunnel has no server-sent events).
export async function GET(req: Request) {
  await connection();
  const live = process.env.KAVAL_LIVE === "true";
  const me = personFromRequest(req);
  if (!live) return Response.json({ live: false, me, incidents: [] });
  await startLiveLoop();
  if (!me) return Response.json({ live: true, me: null, incidents: [], problem: liveModeProblem() });
  const incidents = await loadIncidents();
  return Response.json({
    live: true,
    me,
    company: company()?.name ?? null,
    problem: liveModeProblem(),
    watcher: watcherStatus(),
    shop_url: process.env.KAVAL_SHOP_URL ?? null,
    incidents: incidents.slice(0, 20),
    server_time: new Date().toISOString(),
  });
}
