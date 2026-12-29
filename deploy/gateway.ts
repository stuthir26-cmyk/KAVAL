// The single front door to Kaval. Each company has its own Kaval process behind it; the access
// code decides which one a person enters.
//
// The company cookie only chooses where to knock. Each process still checks its own signed
// session, so changing the cookie to another company just shows that company's sign-in page.

import { timingSafeEqual } from "node:crypto";
import { createServer, request, type IncomingMessage, type Server, type ServerResponse } from "node:http";

export interface Door {
  id: string;
  port: number;
  /** KAVAL_ACCESS_CODES format: Name:role:code, comma separated. */
  codes: string;
}
const COOKIE = "kaval_company";
const LOGIN = "/api/auth/login";

function same(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** The company whose list holds this code, or undefined. */
export function doorForCode(doors: Door[], code: string): Door | undefined {
  return doors.find((d) => d.codes.split(",").some((entry) => entry.split(":").length === 3 && same(entry.split(":")[2], code.trim())));
}

function doorForCookie(doors: Door[], req: IncomingMessage): Door {
  const id = (req.headers.cookie ?? "").match(new RegExp(`(?:^|;\\s*)${COOKIE}=([a-z]+)`))?.[1];
  return doors.find((d) => d.id === id) ?? doors[0];
}

function forward(door: Door, req: IncomingMessage, res: ServerResponse, body?: Buffer, enter = false) {
  const up = request(
    {
      host: "127.0.0.1",
      port: door.port,
      method: req.method,
      path: req.url,
      // Never trust the visitor's own claim about where they come from.
      headers: { ...req.headers, "x-forwarded-for": req.socket.remoteAddress ?? "local", "x-forwarded-host": req.headers.host },
    },
    (r) => {
      const headers = { ...r.headers };
      if (enter && r.statusCode === 200) headers["set-cookie"] = [...(r.headers["set-cookie"] ?? []), `${COOKIE}=${door.id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=43200`];
      res.writeHead(r.statusCode ?? 502, headers);
      r.pipe(res);
    },
  );
  up.on("error", () => {
    if (!res.headersSent) res.writeHead(502, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "Kaval is starting. Try again in a moment." }));
  });
  res.on("close", () => up.destroy());
  if (body) up.end(body);
  else req.pipe(up);
}

export function gateway(doors: Door[]): Server {
  return createServer(async (req, res) => {
    if (req.method !== "POST" || req.url?.split("?")[0] !== LOGIN) return forward(doorForCookie(doors, req), req, res);
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of req as AsyncIterable<Buffer>) {
      size += c.length;
      if (size > 4096) return void res.writeHead(413).end();
      chunks.push(c);
    }
    const body = Buffer.concat(chunks);
    let code = "";
    try {
      code = String((JSON.parse(body.toString()) as { code?: unknown }).code ?? "");
    } catch {
      /* the company's own sign-in answers a malformed request */
    }
    // A wrong code goes to the first company, which counts it and slows down guessing.
    forward(doorForCode(doors, code) ?? doors[0], req, res, body, true);
  });
}
