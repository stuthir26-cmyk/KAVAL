import { personForCode, sessionCookie } from "@/lib/live/auth";

const tries = new Map<string, { n: number; until: number }>();

// Sign in with a named access code. Slows down guessing: 5 wrong codes lock that address for a minute.
export async function POST(req: Request) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const t = tries.get(ip);
  if (t && t.n >= 5 && t.until > Date.now()) return Response.json({ error: "Too many wrong codes. Wait a minute." }, { status: 429 });
  const b = (await req.json().catch(() => ({}))) as { code?: string };
  const person = personForCode(String(b.code ?? "").slice(0, 100));
  if (!person) {
    tries.set(ip, { n: (t && t.until > Date.now() ? t.n : 0) + 1, until: Date.now() + 60000 });
    return Response.json({ error: "That code is not on the list." }, { status: 401 });
  }
  tries.delete(ip);
  return Response.json({ me: person }, { headers: { "set-cookie": sessionCookie(person) } });
}
