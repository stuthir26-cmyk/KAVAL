// Sign-in for live mode: each person gets a named access code with a role.
// Viewers see everything; only approvers can approve a fix. The name in the audit log
// comes from the signed session cookie, never from what the browser sends.
//
// KAVAL_ACCESS_CODES="Stuthi:approver:7f3a9c21,Judge:viewer:51be0d44"

import { timingSafeEqual } from "node:crypto";
import { sign } from "../actions";

export type Role = "approver" | "viewer";
export interface Person {
  name: string;
  role: Role;
}

const COOKIE = "kaval_session";
const SESSION_MS = 12 * 60 * 60 * 1000;

export function accessCodes(env: Record<string, string | undefined> = process.env): (Person & { code: string })[] {
  return (env.KAVAL_ACCESS_CODES ?? "")
    .split(",")
    .map((x) => x.trim().split(":"))
    .filter((p) => p.length === 3 && p[0] && p[2] && (p[1] === "approver" || p[1] === "viewer"))
    .map(([name, role, code]) => ({ name: name.slice(0, 40), role: role as Role, code }));
}

function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Email and password sign-in, like PagerDuty's.
 * KAVAL_USERS="stuthi@team.in:approver:a-long-password:Stuthi,judge@codered.in:viewer:another-password"
 */
export function users(env: Record<string, string | undefined> = process.env): (Person & { email: string; password: string })[] {
  return (env.KAVAL_USERS ?? "")
    .split(",")
    .map((x) => x.trim().split(":"))
    .filter((p) => p.length >= 3 && p[0].includes("@") && p[2] && (p[1] === "approver" || p[1] === "viewer"))
    .map(([email, role, password, name]) => {
      const local = email.split("@")[0];
      return { email: email.toLowerCase(), role: role as Role, password, name: (name || local.charAt(0).toUpperCase() + local.slice(1)).slice(0, 40) };
    });
}

export function personForLogin(email: string, password: string, env?: Record<string, string | undefined>): Person | null {
  const hit = users(env).find((u) => u.email === email.trim().toLowerCase());
  // Compare even when the email is unknown, so timing doesn't reveal which emails exist.
  const ok = same(hit?.password ?? "\u0000-no-user", password);
  return hit && ok ? { name: hit.name, role: hit.role } : null;
}

export function personForCode(code: string, env?: Record<string, string | undefined>): Person | null {
  const hit = accessCodes(env).find((p) => same(p.code, code.trim()));
  return hit ? { name: hit.name, role: hit.role } : null;
}

export function sessionValue(p: Person, now = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ n: p.name, r: p.role, e: now + SESSION_MS })).toString("base64url");
  return `${body}.${sign(`session|${body}`).slice(0, 40)}`;
}

export function personFromValue(v: string | undefined, now = Date.now()): Person | null {
  if (!v) return null;
  const [body, sig] = v.split(".");
  if (!body || !sig || !same(sign(`session|${body}`).slice(0, 40), sig)) return null;
  try {
    const j = JSON.parse(Buffer.from(body, "base64url").toString()) as { n: string; r: Role; e: number };
    if (j.e < now) return null;
    // A code removed from KAVAL_ACCESS_CODES stops working at once.
    if (![...accessCodes(), ...users()].some((p) => p.name === j.n && p.role === j.r)) return null;
    return { name: j.n, role: j.r };
  } catch {
    return null;
  }
}

export function personFromRequest(req: Request): Person | null {
  const cookie = req.headers.get("cookie") ?? "";
  const m = cookie.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  return personFromValue(m ? decodeURIComponent(m[1]) : undefined);
}

export function sessionCookie(p: Person | null): string {
  const secure = process.env.KAVAL_COOKIE_SECURE === "true" ? "; Secure" : "";
  return p
    ? `${COOKIE}=${encodeURIComponent(sessionValue(p))}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_MS / 1000}${secure}`
    : `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}
