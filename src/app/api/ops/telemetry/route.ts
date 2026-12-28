import { opsTelemetry } from "@/lib/atlas/atlas";
import { opsDenied } from "../_auth";

export async function GET(req: Request) {
  const no = opsDenied(req);
  if (no) return no;
  return Response.json(await opsTelemetry());
}
