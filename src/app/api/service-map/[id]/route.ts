import { connection } from "next/server";
import { SCENARIOS } from "@/fixtures";
import { signedIn } from "@/lib/live/http";
import { serviceMap } from "@/lib/service-map";
import { loadDoc } from "@/lib/store";
import type { Telemetry } from "@/lib/types";

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await ctx.params;
  let telemetry: Telemetry | undefined | null;
  if (new URL(request.url).searchParams.get("source") === "live") {
    const auth = signedIn(request);
    if ("error" in auth) return auth.error;
    telemetry = await loadDoc<Telemetry>(`telemetry:${id}`);
  } else {
    telemetry = SCENARIOS.find((s) => s.id === id)?.telemetry;
  }
  if (!telemetry?.services.length || !telemetry.points) {
    return Response.json({ error: "No saved telemetry for this incident." }, { status: 404 });
  }
  return Response.json(serviceMap(telemetry), { headers: { "Cache-Control": "private, no-store" } });
}
