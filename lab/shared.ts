import { randomUUID } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { join, resolve } from "node:path";
import { mkdirSync } from "node:fs";

export const home = resolve(process.env.KAVAL_LAB_DIR || ".kaval/phase2");
mkdirSync(home, { recursive: true });
export const port = Number(process.env.KAVAL_LAB_PORT || 4280);
export const base = "http://127.0.0.1:";
export const shop = base + port,
  provider = base + (port + 1),
  control = base + (port + 2);
export const assets = join(process.cwd(), "lab", "site");
export const secret = process.env.KAVAL_LAB_TOKEN;
export const now = () => new Date().toISOString();
export const id = (prefix: string) =>
  prefix + "-" + randomUUID().slice(0, 8).toUpperCase();
export class Failure extends Error {
  constructor(
    message: string,
    public code = 409,
  ) {
    super(message);
  }
}
export function check(ok: unknown, message: string, status = 409): asserts ok {
  if (!ok) throw new Failure(message, status);
}
export async function read(req: IncomingMessage) {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    check(raw.length < 16384, "Body too large", 413);
  }
  return JSON.parse(raw || "{}");
}
export function listen(
  url: string,
  run: (
    req: IncomingMessage,
    res: ServerResponse,
    path: string,
  ) => Promise<unknown>,
) {
  check(secret && secret.length >= 32, "Start with npm run phase2.");
  const server = createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Type", "application/json");
    try {
      check("http://" + req.headers.host === url, "Use the loopback URL", 403);
      if (req.headers.origin)
        check(req.headers.origin === url, "Wrong origin", 403);
      check(["GET", "POST"].includes(req.method || ""), "Invalid method", 405);
      const result = await run(req, res, new URL(req.url!, url).pathname);
      if (!res.writableEnded) res.end(JSON.stringify(result));
    } catch (e) {
      if (res.writableEnded) return;
      if (!(e instanceof Failure)) console.error(e);
      res.statusCode = e instanceof Failure ? e.code : 500;
      res.end(
        JSON.stringify({
          error:
            e instanceof Failure
              ? e.message
              : "Service unavailable. Check the lab terminal.",
        }),
      );
    }
  });
  server.listen(Number(new URL(url).port), "127.0.0.1");
  return server;
}
export function internal(req: IncomingMessage) {
  check(
    req.headers.authorization === "Bearer " + secret,
    "Private service",
    403,
  );
}
export async function call<T>(
  url: string,
  data?: unknown,
  ms = 4000,
): Promise<T> {
  const response = await fetch(url, {
    method: data ? "POST" : "GET",
    headers: {
      authorization: "Bearer " + secret,
      "content-type": "application/json",
    },
    body: data ? JSON.stringify(data) : undefined,
    signal: AbortSignal.timeout(ms),
  });
  const json = await response.json();
  if (!response.ok)
    throw new Failure(
      json.error || "Local service rejected request",
      response.status,
    );
  return json as T;
}
export const endpoints = { checkout: "/v1/authorize", issuance: "/v1/issue" };
export type Step = keyof typeof endpoints;
export type Profile = "payment" | "policy" | "both";
export const steps: Step[] = ["checkout", "issuance"];
export type Reading = {
  at: string;
  checkout: number;
  issuance: number;
  payment: number;
  version: string;
};
export type Purchase = {
  ref: string;
  quote: string;
  price: number;
  at: string;
  version: string;
  policy?: string;
  result: Record<Step, number>;
  duration: number;
};
export type Revision = {
  version: string;
  routes: typeof endpoints;
  at: string;
};
export type Snapshot = {
  run: string;
  active: Revision;
  previous: Revision | null;
  repaired: boolean;
  protected: boolean;
  attempts: Purchase[];
  samples: Reading[];
  decoy?: string;
};

// A gap cannot count towards a consecutive healthy window.
export function healthyCount(s: Snapshot) {
  let end = Date.now(),
    count = 0;
  for (let i = s.samples.length - 1; i >= 0 && count < 24; i--) {
    const r = s.samples[i];
    const at = Date.parse(r.at);
    if (
      r.version !== s.active.version ||
      r.payment !== 200 ||
      !steps.every((k) => r[k] === 200) ||
      end - at > 2700
    )
      break;
    count++;
    end = at;
  }
  return count;
}
