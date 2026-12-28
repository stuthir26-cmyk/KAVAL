// Small key-value store for the Atlas demo. Upstash Redis over REST when the Vercel
// store is attached (KV_REST_API_URL + KV_REST_API_TOKEN); otherwise one in-memory map,
// which is enough for `next dev` or `next start` on a single laptop.

type Cmd = (string | number)[];

function cfg(): { url: string; token: string } | null {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token && process.env.ATLAS_MEMORY !== "true" ? { url: url.replace(/\/$/, ""), token } : null;
}

export const kvKind = () => (cfg() ? "redis" : "memory");

const mem = ((globalThis as unknown as { __atlasKv?: Map<string, unknown> }).__atlasKv ??= new Map());

async function pipeline(cmds: Cmd[]): Promise<unknown[]> {
  const c = cfg();
  if (!c) return cmds.map(local);
  const r = await fetch(`${c.url}/pipeline`, {
    method: "POST",
    headers: { authorization: `Bearer ${c.token}`, "content-type": "application/json" },
    body: JSON.stringify(cmds),
    cache: "no-store",
    signal: AbortSignal.timeout(5000),
  });
  if (!r.ok) throw new Error(`store ${r.status}`);
  const out = (await r.json()) as { result?: unknown; error?: string }[];
  const err = out.find((x) => x.error);
  if (err) throw new Error(err.error);
  return out.map((x) => x.result);
}

function local([op, key, ...args]: Cmd): unknown {
  const k = String(key);
  switch (op) {
    case "GET":
      return mem.has(k) ? mem.get(k) : null;
    case "SET": {
      const nx = args.includes("NX");
      if (nx && mem.has(k)) return null;
      mem.set(k, String(args[0]));
      const px = args.indexOf("PX");
      if (px >= 0) setTimeout(() => mem.get(k) === String(args[0]) && mem.delete(k), Number(args[px + 1])).unref?.();
      return "OK";
    }
    case "DEL":
      return [k, ...args.map(String)].reduce((n, x) => n + (mem.delete(x) ? 1 : 0), 0);
    case "LPUSH": {
      const l = (mem.get(k) as string[] | undefined) ?? [];
      l.unshift(...args.map(String).reverse());
      mem.set(k, l);
      return l.length;
    }
    case "LTRIM": {
      const l = (mem.get(k) as string[] | undefined) ?? [];
      mem.set(k, l.slice(Number(args[0]), Number(args[1]) + 1));
      return "OK";
    }
    case "LRANGE": {
      const l = (mem.get(k) as string[] | undefined) ?? [];
      const end = Number(args[1]);
      return l.slice(Number(args[0]), end < 0 ? undefined : end + 1);
    }
    case "INCR": {
      const n = Number(mem.get(k) ?? 0) + 1;
      mem.set(k, String(n));
      return n;
    }
  }
  throw new Error(`unsupported ${op}`);
}

export async function getJson<T>(key: string): Promise<T | null> {
  const [v] = await pipeline([["GET", key]]);
  return typeof v === "string" ? (JSON.parse(v) as T) : null;
}
export async function setJson(key: string, value: unknown): Promise<void> {
  await pipeline([["SET", key, JSON.stringify(value)]]);
}
export async function del(...keys: string[]): Promise<void> {
  if (keys.length) await pipeline([["DEL", ...keys]]);
}
export async function push(key: string, value: unknown, keep: number): Promise<void> {
  await pipeline([
    ["LPUSH", key, JSON.stringify(value)],
    ["LTRIM", key, 0, keep - 1],
  ]);
}
/** Newest first. */
export async function range<T>(key: string, n: number): Promise<T[]> {
  const [v] = await pipeline([["LRANGE", key, 0, n - 1]]);
  return ((v as string[]) ?? []).map((s) => JSON.parse(s) as T);
}
export async function many(cmds: Cmd[]): Promise<unknown[]> {
  return pipeline(cmds);
}

/** A short lock so two requests can't change the same thing at once. */
export async function withLock<T>(name: string, fn: () => Promise<T>): Promise<T | null> {
  const token = Math.random().toString(36).slice(2);
  const [ok] = await pipeline([["SET", `lock:${name}`, token, "NX", "PX", 10000]]);
  if (ok !== "OK") return null;
  try {
    return await fn();
  } finally {
    const [cur] = await pipeline([["GET", `lock:${name}`]]);
    if (cur === token) await pipeline([["DEL", `lock:${name}`]]);
  }
}
