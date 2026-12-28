import { personFromRequest } from "@/lib/live/auth";

// Loopback only. The browser never sees the private service credential.
export async function POST(req: Request) {
  const night = new URL(req.url).searchParams.get("app") === "night";
  const token = night
    ? process.env.KAVAL_TICKET_TOKEN
    : process.env.KAVAL_LAB_TOKEN;
  if (!token || process.env.VERCEL)
    return Response.json(
      {
        error: "Run npm run phase2 to connect the independent insurance site.",
      },
      { status: 404 },
    );
  const me = personFromRequest(req);
  if (!me)
    return Response.json(
      { error: "Sign in with your local access code." },
      { status: 401 },
    );
  const origin = req.headers.get("origin");
  if (
    (origin && origin !== "http://" + req.headers.get("host")) ||
    req.headers.get("content-type") !== "application/json"
  )
    return Response.json({ error: "Invalid source" }, { status: 403 });
  const { op, run, version, input } =
    (await req.json().catch(() => null)) ?? {};
  try {
    const r = await fetch(
      "http://127.0.0.1:" +
        (Number(process.env.KAVAL_LAB_PORT || 4280) + (night ? 4 : 2)) +
        "/",
      {
        method: "POST",
        headers: {
          authorization: "Bearer " + token,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          op,
          run,
          version,
          input,
          actor: me.name,
          role: me.role,
        }),
        cache: "no-store",
        signal: AbortSignal.timeout(op === "compare" ? 140000 : 45000),
      },
    );
    return Response.json(
      { ...(await r.json()), me },
      { status: r.status, headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return Response.json(
      { error: "The local monitor is unreachable. Check the lab terminal." },
      { status: 503 },
    );
  }
}
