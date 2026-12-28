// Standalone sandbox. Neither test authorizations nor probes transfer money.
import { listen, provider, internal, read, check, endpoints } from "./shared";
listen(provider, async (req, res, path) => {
  internal(req);
  if (path === "/health") return { ok: true };
  check(req.method === "POST", "POST required", 405);
  const { service, intent, probe } = await read(req);
  check(
    Object.hasOwn(endpoints, service) &&
      path === endpoints[service as keyof typeof endpoints],
    "Unknown provider route",
    404,
  );
  check(probe === true || typeof intent === "string", "Missing intent", 400);
  return { accepted: true, probe: !!probe };
});
