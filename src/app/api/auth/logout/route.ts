import { sessionCookie } from "@/lib/live/auth";

export async function POST() {
  return Response.json({ me: null }, { headers: { "set-cookie": sessionCookie(null) } });
}
