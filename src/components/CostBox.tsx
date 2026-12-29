import type { Verdict } from "@/lib/types";

export const rupees = (n: number) => `₹${n.toFixed(n > 0 && n < 1 ? 3 : 2)}`;

/** What this investigation's Gemini calls cost, in total and one by one. */
export default function CostBox({ stats, model }: { stats: Verdict["stats"]; model?: string }) {
  const calls = stats.api_calls;
  if (!calls || stats.est_cost_inr === undefined) return null; // saved before costs were kept
  const n = calls.length;
  return (
    <aside className="cost-box" aria-label="Estimated API cost of this run">
      <span>
        This run cost about <b>{rupees(stats.est_cost_inr)}</b>
      </span>
      <span className="muted">
        {n ? `${n} API call${n === 1 ? "" : "s"} · ${rupees(stats.est_cost_inr / n)} per call on average · ${model ?? "Gemini"}` : "No Gemini calls were billed"}
      </span>
      {n > 0 && (
        <ol>
          {calls.map((c, i) => (
            <li key={i}>
              <span className="muted">
                Call {i + 1}: {c.prompt_tokens.toLocaleString("en-IN")} tokens in, {c.output_tokens.toLocaleString("en-IN")} out
              </span>
              <span>{rupees(c.inr)}</span>
            </li>
          ))}
        </ol>
      )}
      <span className="muted">Estimate at Google&rsquo;s paid prices. The free tier bills nothing.</span>
    </aside>
  );
}
