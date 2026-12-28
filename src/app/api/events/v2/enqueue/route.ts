import { after } from "next/server";
import { ingest, runInvestigation } from "@/lib/atlas/oncall";

export const maxDuration = 60;

// Kaval's events intake, in the same shape as PagerDuty's Events API v2.
export async function POST(req: Request) {
  const b = await req.json().catch(() => null);
  if (!b || typeof b !== "object") return Response.json({ status: "invalid event", message: "Body must be JSON." }, { status: 400 });
  const r = await ingest(b);
  if (r.investigate) {
    const id = r.investigate;
    after(() => runInvestigation(id));
  }
  return Response.json(r.body, { status: r.status });
}
