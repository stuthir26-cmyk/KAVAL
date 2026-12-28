import { GoogleGenAI } from "@google/genai";
import { getDefaultModel, geminiConfigured } from "../../src/lib/gemini";
import { minimum, normal } from "./contract";
import { guards, validEdit, type Fixture, type Edit } from "./validation";
import { offlineEdit } from "./correction";
export async function suggest(fixture: Fixture) {
  let origin = "Local rule · Gemini not configured";
  if (geminiConfigured()) {
    try {
      const client = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
      const result = await client.models.generateContent({
        model: getDefaultModel(),
        contents: JSON.stringify({
          task: "Propose a minimal repair for an expired seat hold. Restore the last verified duration. Select one preventive source condition enforcing the minimum. Return JSON with seconds and condition only.",
          badSeconds: fixture.original,
          elapsedMs: fixture.elapsed,
          lastVerifiedSeconds: normal,
          minimum,
          allowedConditions: guards,
        }),
        config: {
          temperature: 0,
          responseMimeType: "application/json",
          abortSignal: AbortSignal.timeout(8000),
        },
      });
      const edit = JSON.parse(result.text ?? "{}") as Edit;
      if (validEdit(edit, normal))
        return { origin: "Gemini · constrained proposal", edit };
      origin = "Local rule · model output outside scope";
    } catch {
      origin = "Local rule · Gemini unavailable";
    }
  }
  return { edit: offlineEdit(), origin };
}
