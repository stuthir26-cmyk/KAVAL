// How Atlas reports to Kaval: PagerDuty Events API v2 messages with Atlas's
// integration key. When KAVAL_EVENTS_URL is set (two separate apps) they go over
// HTTPS; when both run in one app (laptop), the same message goes straight to the handler.

import { after } from "next/server";
import type { EventBody } from "./oncall";

export async function sendEvent(e: Omit<EventBody, "routing_key">): Promise<void> {
  const url = process.env.KAVAL_EVENTS_URL;
  if (url) {
    const body: EventBody = { ...e, routing_key: process.env.KAVAL_INTEGRATION_KEY ?? "" };
    // A protected Vercel preview needs Vercel's automation bypass header on server calls.
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (process.env.KAVAL_VERCEL_BYPASS) headers["x-vercel-protection-bypass"] = process.env.KAVAL_VERCEL_BYPASS;
    await fetch(url, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(6000) }).catch(() => {});
    return;
  }
  const { ingest, runInvestigation, atlasIntegrationKey } = await import("./oncall");
  const r = await ingest({ ...e, routing_key: await atlasIntegrationKey() });
  if (r.investigate) {
    const id = r.investigate;
    after(() => runInvestigation(id));
  }
}
