import { SCENARIOS } from "@/fixtures";
import { personFromRequest } from "@/lib/live/auth";
import { investigate } from "@/lib/investigate";
import { matchAlertToScenario } from "@/lib/match-alert";
import { collectLiveTelemetry, liveSourceConfigured } from "@/lib/sources/live";
import { saveInvestigation, pastIncidents } from "@/lib/store";
import { proposalSig } from "@/lib/actions";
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
  if ((body?.live || process.env.KAVAL_LIVE === "true") && !personFromRequest(req)) {
    return Response.json({ error: "Sign in to investigate in live mode." }, { status: 401 });
  }
  let telemetry: Telemetry | undefined;
  let scenarioId = body.scenario_id;
  let alertText = typeof body.alert_text === "string" ? body.alert_text.slice(0, 1200) : undefined;
  let matchedReason: string | undefined;

  if (body.live) {
    if (!liveSourceConfigured()) {
      return Response.json(
        { error: "LiveSource is not configured. Set PROM_URL, LOKI_URL, OPENSEARCH_URL, or JAEGER_URL." },
        { status: 400 },
      );
    }
    telemetry = await collectLiveTelemetry({ stack: body.stack === "otel" ? "otel" : "boutique" });
  } else if (scenarioId) {
    telemetry = SCENARIOS.find((s) => s.id === scenarioId)?.telemetry;
    if (!telemetry) return Response.json({ error: `Unknown scenario ${scenarioId}.` }, { status: 404 });
  } else if (body.telemetry) {
    const t = body.telemetry;
    if (!t.start || !t.metrics || !Array.isArray(t.logs) || !Array.isArray(t.alerts)) {
      return Response.json({ error: "Telemetry is missing start, metrics, logs or alerts." }, { status: 400 });
    }
    telemetry = { ...t, spans: t.spans ?? [], events: t.events ?? [], changes: t.changes ?? [], missing: t.missing ?? [] };
  } else if (alertText && alertText.trim()) {
    const match = matchAlertToScenario(alertText, SCENARIOS);
    if (!match) {
      return Response.json(
        { error: "Could not match that alert text to a scenario. Mention a service name, symptom, or scenario ID." },
        { status: 400 },
      );
    }
    scenarioId = match.scenario.id;
    telemetry = match.scenario.telemetry;
    alertText = match.alert_summary;
    matchedReason = match.reason;
  } else {
    return Response.json({ error: "Send a scenario_id, alert_text, telemetry window, or live: true." }, { status: 400 });
  }
  const simulate = body.simulate === "429" || body.simulate === "timeout" ? body.simulate : undefined;
  const drop = (body.drop ?? []).filter((d) => d === "trace" || d === "log");
  try {
    const v = await investigate(structuredClone(telemetry), { scenarioId, alertText: alertText?.slice(0, 400), simulate, dropSources: drop, history: await pastIncidents() });
    if (v.action) v.action.sig = proposalSig(v.investigation_id, v.action);
    await saveInvestigation(v);
    return Response.json(matchedReason ? { ...v, matched_reason: matchedReason } : v);
  } catch (e) {
    return Response.json({ error: `Investigation failed: ${(e as Error).message}` }, { status: 500 });
  }
}
