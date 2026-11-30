import { isRecordedScenario, SCENARIOS } from "@/fixtures";
import { lanesOf } from "@/lib/lanes";

// Scenario list for the alert inbox. Ground truth is deliberately left out.
export async function GET() {
  return Response.json(
    SCENARIOS.map((s) => {
      const first = s.telemetry.alerts.find((a) => a.severity === "critical") ?? s.telemetry.alerts[0];
      return {
        id: s.id,
        title: s.title,
        dataset: isRecordedScenario(s) ? "recorded" : "synthetic",
        window_start: s.telemetry.start,
        alerts: s.telemetry.alerts.length,
        services_alerting: new Set(s.telemetry.alerts.map((a) => a.service)).size,
        first_alert: first ?? null,
        missing: s.telemetry.missing,
        provenance: s.provenance,
        lanes: lanesOf(s.telemetry),
      };
    }),
  );
}
