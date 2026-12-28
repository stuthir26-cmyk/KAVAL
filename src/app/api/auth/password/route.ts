import { personForLogin, sessionCookie } from "@/lib/live/auth";

const tries = new Map<string, { n: number; until: number }>();

// Email and password sign-in. 5 wrong tries lock that address for a minute.
export async function POST(req: Request) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const t = tries.get(ip);
  if (t && t.n >= 5 && t.until > Date.now()) return Response.json({ error: "Too many wrong tries. Wait a minute." }, { status: 429 });
  const b = (await req.json().catch(() => ({}))) as { email?: string; password?: string };
  const person = personForLogin(String(b.email ?? "").slice(0, 120), String(b.password ?? "").slice(0, 200));
  if (!person) {
    tries.set(ip, { n: (t && t.until > Date.now() ? t.n : 0) + 1, until: Date.now() + 60000 });
    return Response.json({ error: "Email or password is incorrect." }, { status: 401 });
  }
  tries.delete(ip);
  return Response.json({ me: person }, { headers: { "set-cookie": sessionCookie(person) } });
}
