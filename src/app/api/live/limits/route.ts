import { proveLimits } from "@/lib/live/incidents";
import { signedIn } from "@/lib/live/http";

// Demo: asks the cluster to delete a shop service as Kaval (server-side trial run, changes
// nothing). The cluster refuses, because Kaval's account has no delete permission.
export async function POST(req: Request) {
  const s = signedIn(req);
  if ("error" in s) return s.error;
  if (process.env.KAVAL_LIVE !== "true") return Response.json({ error: "Live mode only." }, { status: 400 });
  return Response.json(await proveLimits());
}
