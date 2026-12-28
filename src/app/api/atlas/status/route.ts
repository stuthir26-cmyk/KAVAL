import { connection } from "next/server";
import { current, checks, PLANS } from "@/lib/atlas/atlas";
import { probeAndAlert } from "@/lib/atlas/monitor";


// What the customer site needs: plans, the release in the footer, and whether checkout answers.
export async function GET() {
  await connection();
  // Atlas's synthetic monitor also runs while the customer site is open, so Atlas keeps
  // checking and paging even when no one has Kaval open. Kaval picks the events up later.
  await probeAndAlert().catch(() => {});
  const [rel, last] = await Promise.all([current(), checks(2)]);
  const healthy = last.length ? last.every((c) => c.checkout.status === 200 && c.issuance.status === 200) : true;
  return Response.json({ release: rel.id, help_label: rel.help_label, healthy, plans: PLANS });
}
