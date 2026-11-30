import { SCENARIOS } from "@/fixtures";

// Known cause, for revealing after the engineer has decided (and for the eval).
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const s = SCENARIOS.find((x) => x.id === id);
  if (!s) return Response.json({ error: "Unknown scenario." }, { status: 404 });
  return Response.json({ id: s.id, title: s.title, truth: s.truth, inject: s.inject, provenance: s.provenance });
}
