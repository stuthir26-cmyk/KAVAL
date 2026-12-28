import * as atlas from "@/lib/atlas/client";
import { currentIncident, shownVerdict, services } from "@/lib/atlas/oncall";
import { signedIn } from "@/lib/live/http";
import { kvKind } from "@/lib/atlas/kv";

export const maxDuration = 60;

// Called once a second by the on-call screen. It asks Atlas's monitor to run one
// test-mode check (Atlas pages Kaval itself if checkout fails twice), then returns
// what the screen shows.
export async function GET(req: Request) {
  const s = signedIn(req);
  if ("error" in s) return s.error;
  let atlasError: string | null = null;
  await atlas.probe().catch((e: Error) => (atlasError = e.message));
  const [data, inc, svcs] = await Promise.all([atlas.telemetry().catch(() => null), currentIncident(), services()]);
  const all = data?.checks ?? [];
  const firstBad = all.findIndex((c) => c.checkout.status !== 200);
  const healthyRun = firstBad < 0 ? all.length : firstBad;
  return Response.json({
    me: s.person,
    store: kvKind(),
    atlas: { remote: atlas.atlasRemote(), error: atlasError ?? (data ? null : "Atlas didn't answer.") },
    release: data?.release ?? null,
    releases: data?.releases.slice(0, 6) ?? [],
    blocked: data?.blocked.slice(0, 3) ?? [],
    checks: all.slice(0, 60).map((c) => ({ ts: c.ts, checkout: c.checkout.status, issuance: c.issuance.status, gateway: c.gateway.status })),
    healthy_run: healthyRun,
    service: { id: svcs[0].id, name: svcs[0].name, last_event_at: svcs[0].last_event_at },
    incident: inc ? { ...inc, verdict: shownVerdict(inc), rules: undefined, gemini: undefined, rules_ms: inc.rules?.stats.elapsed_ms, gemini_ms: inc.gemini?.stats.elapsed_ms } : null,
  });
}
