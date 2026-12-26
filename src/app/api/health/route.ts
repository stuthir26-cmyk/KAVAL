import { connection } from "next/server";
import { geminiConfigured, DEFAULT_MODEL } from "@/lib/gemini";
import { liveSourceStatus } from "@/lib/sources/live";
import { gcpSourceConfigured } from "@/lib/sources/gcp";
import { storeKind } from "@/lib/store";
import { liveModeProblem } from "@/lib/actions";


// Lets the UI say up front whether Gemini is reachable, without exposing the key.
export async function GET() {
  await connection();
  return Response.json({
    gemini_configured: geminiConfigured(),
    model: DEFAULT_MODEL,
    apply_mode: process.env.KAVAL_ALLOW_APPLY === "true" && !process.env.VERCEL ? "live" : "simulated",
    live_source: liveSourceStatus(),
    gcp_source_configured: gcpSourceConfigured(),
    audit_store: storeKind(),
    live_mode: process.env.KAVAL_LIVE === "true" ? { on: true, problem: liveModeProblem() } : { on: false },
    data: "replay fixtures (synthetic, labelled)",
  });
}
