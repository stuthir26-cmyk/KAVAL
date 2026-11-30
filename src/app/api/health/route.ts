import { connection } from "next/server";
import { geminiConfigured, DEFAULT_MODEL } from "@/lib/gemini";


// Lets the UI say up front whether Gemini is reachable, without exposing the key.
export async function GET() {
  await connection();
  return Response.json({
    gemini_configured: geminiConfigured(),
    model: DEFAULT_MODEL,
    apply_mode: process.env.KAVAL_ALLOW_APPLY === "true" && !process.env.VERCEL ? "live" : "simulated",
    data: "replay fixtures (synthetic, labelled)",
  });
}
