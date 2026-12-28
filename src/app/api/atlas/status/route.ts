import { connection } from "next/server";
import { current, checks, PLANS } from "@/lib/atlas/atlas";


// What the customer site needs: plans, the release in the footer, and whether checkout answers.
export async function GET() {
  await connection();
  const [rel, last] = await Promise.all([current(), checks(2)]);
  const healthy = last.length ? last.every((c) => c.checkout.status === 200 && c.issuance.status === 200) : true;
  return Response.json({ release: rel.id, help_label: rel.help_label, healthy, plans: PLANS });
}
