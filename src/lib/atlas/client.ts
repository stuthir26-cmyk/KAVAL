// Kaval's view of Atlas. With ATLAS_URL set, every call goes over HTTPS to Atlas's
// ops API with the ops token. Without it (one app on a laptop), the same functions
// are called directly.

import { after } from "next/server";
import * as atlas from "./atlas";
import { ingest, runInvestigation, type EventBody } from "./oncall";
import type { OpsTelemetry, Release, RepairResult, BlockedRelease } from "./atlas";

const base = () => process.env.ATLAS_URL?.replace(/\/$/, "");

async function ops<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(`${base()}/api/ops/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { authorization: `Bearer ${atlas.opsToken()}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok && !("ok" in j)) throw new Error((j as { error?: string }).error ?? `Atlas returned ${r.status}`);
  return j as T;
}

export const atlasRemote = () => Boolean(base());
export const atlasSiteUrl = () => `${base() ?? ""}/atlas`;

export async function probe(): Promise<void> {
  if (base()) {
    const r = await ops<{ events?: EventBody[] }>("probe", {});
    // Events Atlas queued for us (pull mode) go through the same intake as a push.
    for (const e of r.events ?? []) {
      const res = await ingest(e);
      if (res.investigate) {
        const id = res.investigate;
        after(() => runInvestigation(id));
      }
    }
  }
  else await (await import("./monitor")).probeAndAlert();
}
export async function telemetry(): Promise<OpsTelemetry> {
  return base() ? ops<OpsTelemetry>("telemetry") : atlas.opsTelemetry();
}
export async function restore(expect: string, by: string): Promise<RepairResult> {
  return base() ? ops<RepairResult>("restore", { expect_release: expect, approved_by: by }) : atlas.restoreRoute(atlas.opsToken(), expect, by);
}
export async function shipBad(by: string): Promise<{ ok: true; release: Release } | { ok: false; reason: string; blocked: BlockedRelease }> {
  return base() ? ops("release", { by }) : atlas.shipBadRelease(by);
}
export async function guard(by: string): Promise<Release | null> {
  if (!base()) return atlas.enableReleaseCheck(atlas.opsToken(), by);
  const r = await ops<{ release: Release | null }>("guard", { approved_by: by });
  return r.release;
}
export async function reset(): Promise<void> {
  if (base()) await ops("reset", {});
  else await atlas.resetAtlas();
}
