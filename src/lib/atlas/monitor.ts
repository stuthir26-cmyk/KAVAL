// Atlas's synthetic monitor: one test-mode check of every payment step. Two failed
// checks in a row send a trigger event to Kaval, like any monitor paging PagerDuty.

import { runCheck, checks, current } from "./atlas";
import { sendEvent } from "./send";
import { getJson, setJson } from "./kv";

export async function probeAndAlert() {
  await runCheck();
  const [list, rel] = await Promise.all([checks(3), current()]);
  const bad = list.length >= 2 && list[0].checkout.status !== 200 && list[1].checkout.status !== 200 && list[0].release === rel.id;
  const sent = await getJson<{ release: string }>("atlas:alerted");
  if (bad && sent?.release !== rel.id) {
    await setJson("atlas:alerted", { release: rel.id });
    await sendEvent({
      event_action: "trigger",
      dedup_key: "atlas-checkout",
      payload: { summary: `Checkout failing on Atlas Travel: payment gateway returned ${list[0].checkout.status}`, source: "atlas-synthetic-monitor", severity: "critical", timestamp: list[1].ts, custom_details: { release: rel.id, status: list[0].checkout.status } },
    });
  }
  return list[0] ?? null;
}
