import { SCENARIOS } from "@/fixtures";
import { investigate } from "@/lib/investigate";
import { collectLiveTelemetry, liveSourceConfigured } from "@/lib/sources/live";
import { saveInvestigation, pastIncidents } from "@/lib/store";
import type { Telemetry } from "@/lib/types";

export const maxDuration = 60;

interface Body {
  scenario_id?: string;
  telemetry?: Telemetry;
  live?: boolean;
  stack?: "boutique" | "otel";
  alert_text?: string;
  simulate?: "429" | "timeout";
  drop?: ("trace" | "log")[];
}

export async function POST(req: Request) {
  let body: Body;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Request body must be JSON." }, { status: 400 });
  }
  let telemetry: Telemetry | undefined;
  if (body.live) {
    if (!liveSourceConfigured()) {
      return Response.json(
        { error: "LiveSource is not configured. Set PROM_URL, LOKI_URL, OPENSEARCH_URL, or JAEGER_URL." },
        { status: 400 },
      );
    }
    telemetry = await collectLiveTelemetry({ stack: body.stack === "otel" ? "otel" : "boutique" });
  } else if (body.scenario_id) {
    telemetry = SCENARIOS.find((s) => s.id === body.scenario_id)?.telemetry;
    if (!telemetry) return Response.json({ error: `Unknown scenario ${body.scenario_id}.` }, { status: 404 });
  } else if (body.telemetry) {
    const t = body.telemetry;
    if (!t.start || !t.metrics || !Array.isArray(t.logs) || !Array.isArray(t.alerts)) {
      return Response.json({ error: "Telemetry is missing start, metrics, logs or alerts." }, { status: 400 });
    }
    telemetry = { ...t, spans: t.spans ?? [], events: t.events ?? [], changes: t.changes ?? [], missing: t.missing ?? [] };
  } else {
    return Response.json({ error: "Send a scenario_id, telemetry window, or live: true." }, { status: 400 });
  }
  const simulate = body.simulate === "429" || body.simulate === "timeout" ? body.simulate : undefined;
  const drop = (body.drop ?? []).filter((d) => d === "trace" || d === "log");
  try {
    const v = await investigate(structuredClone(telemetry), { scenarioId: body.scenario_id, alertText: typeof body.alert_text === "string" ? body.alert_text.slice(0, 400) : undefined, simulate, dropSources: drop, history: pastIncidents() });
    saveInvestigation(v);
    return Response.json(v);
  } catch (e) {
    return Response.json({ error: `Investigation failed: ${(e as Error).message}` }, { status: 500 });
  }
}
