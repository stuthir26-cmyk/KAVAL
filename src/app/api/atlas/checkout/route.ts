import { checkout, purchases } from "@/lib/atlas/atlas";
import { sendEvent } from "@/lib/atlas/send";

export const maxDuration = 60;

// The customer presses Pay. A failure is reported to Kaval with its request ID;
// a success is reported as a resolve event.
export async function POST(req: Request) {
  const b = (await req.json().catch(() => ({}))) as { quote_id?: string; plan?: string };
  if (!b.quote_id) return Response.json({ error: "quote_id is required." }, { status: 400 });
  const earlier = await purchases(80);
  const p = await checkout(String(b.quote_id), String(b.plan ?? "explorer"));
  const details = { request_id: p.id, quote_id: p.quote_id, premium: p.premium, release: p.release, route: p.route, status: p.status, trace_id: p.trace_id };
  if (!p.ok) {
    await sendEvent({
      event_action: "trigger",
      dedup_key: "atlas-checkout",
      payload: { summary: `Checkout failing on Atlas Travel: payment gateway returned ${p.status}`, source: "atlas-checkout", severity: "critical", timestamp: p.ts, custom_details: details },
    });
  } else {
    // Every purchase that goes through is reported. Kaval decides whether it closes the
    // incident (it must be the refused customer's quote, if one was refused).
    const retried = earlier.some((x) => x.quote_id === p.quote_id && !x.ok);
    await sendEvent({ event_action: "resolve", dedup_key: "atlas-checkout", payload: { summary: retried ? "Purchase succeeded for a quote that failed earlier" : "Purchase succeeded", source: "atlas-checkout", custom_details: { ...details, policy: p.policy ?? "" } } });
  }
  return Response.json(
    p.ok
      ? { ok: true, request_id: p.id, policy: p.policy, premium: p.premium, plan: p.plan, release: p.release }
      : { ok: false, request_id: p.id, release: p.release, message: "We couldn't complete your purchase. Your quote is saved." },
  );
}
