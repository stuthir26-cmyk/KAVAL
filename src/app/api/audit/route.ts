import { connection } from "next/server";
import { personFromRequest } from "@/lib/live/auth";
import { readAudit, readHistory } from "@/lib/store";


export async function GET(req: Request) {
  await connection();
  if (process.env.KAVAL_LIVE === "true" && !personFromRequest(req)) {
    return Response.json({ error: "Sign in to read live audit entries." }, { status: 401 });
  }
  return Response.json({ audit: await readAudit(), history: await readHistory() });
}
