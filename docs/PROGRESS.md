# Kaval: work progress

CodeRed '26, NTT DATA (Niveus) Track, PS 02: AI Incident Investigation.
Owner: STUTHI. Last updated 26 Dec 2026.

## Latest update (26 Dec 2026, before the finale)

Live at https://kaval-six.vercel.app (deploys from `main`).

1. **Judge mode.** Demo menu → Judge mode. The viewer picks the broken service with the chart hidden, presses Investigate, and a "You vs Kaval" table shows both picks, both times and the known cause. S04 and S07 work best, because the loudest service is not the cause.
2. **Log-volume eval** (`npm run eval:volume`, results in `eval/volume.md` and `eval/volume.svg`). At 20x logs (~4,250 lines), pasting raw logs into Gemini (B1) needs ~122k tokens, gets cut to the newest lines, and loses the broken service's first error in 7 of 7 incidents that log one. Kaval sends the same ~2.5k-token evidence ledger at every volume and stays 14/14 (rule-based).
3. **Durable audit log.** Upstash Redis is attached to the Vercel project (`KV_REST_API_URL`, `KV_REST_API_TOKEN`). Confirms, corrections, rejections, approvals and blocks now persist and are shared; the Audit log tab says "Saved to the team database".
4. **Fixes.** Evidence tags no longer overlap long test names. The fix box header now reads Approved / Blocked / simulated run done. Earlier (13 Dec): the "Investigation not found" error on Approve is gone, and red/green/blue status colours were added.

Still open: recorded fixtures from a real cluster, B3 human-baseline sessions.

## Where things stand

The app runs end to end on localhost on replayed incidents, with or without a Gemini key. It is ready for Vercel: set the env vars in the README and deploy. Real-cluster recording and live apply are written but not yet run.

| Area | Status |
|---|---|
| Product docs (PRD, implementation plan, description, B3 protocol, individual plans) | Done, in `docs/` |
| Who-broke-first ranking, evidence ledger, citation lock | Done |
| Gemini hypotheses with falsification tests | Done, scored with Flash-Lite (see below) |
| Gemini tool-calling round (up to 4 extra read-only tests) | Done, part of the Gemini run |
| Rule-based fallback on no key, 429 or timeout, with retries | Done |
| Gated fix: dry run, approve or block, signed token, allowlist, audit log | Done (apply is simulated) |
| Engineer decision: confirm, correct or reject, saved to history ("Seen before") | Done |
| UI: incident list, "How it spread" lane chart, verdict, suspects, fix, evidence drawer, provenance badges | Done, updated 30 Nov |
| Paste-an-alert input + Alertmanager/plain-text auto-matching | Done |
| LiveSource (`PROM_URL`, `LOKI_URL`, `OPENSEARCH_URL`, `JAEGER_URL`) & GCP stretch adapters | Done (verified with local mock server; not yet run against live cluster) |
| OTel Demo stack scripts (`scripts/otel/`) & recorder (`scripts/record-fixture.ts`) | Done (ready for Docker host) |
| Stretch: cited postmortem draft (with reviewer-edit counter) & Slack approval card | Done |
| Eval script with baselines, `--repeats`, `--only`, `--no-gemini` | Done |
| 14 scenarios (12 faults across 4 types, 2 decoys, 2 with missing data) | Done, **synthetic** |
| Recorded fixtures from a real app | **Not run yet.** Needs a machine with Docker/`kind` (`docker`/`kubectl` unavailable here) |
| Live apply against a real cluster | Not run yet |
| B3 human baseline (Grafana-only timing) | Protocol ready (`docs/b3-protocol.md`); 0 of 3–5 sessions run yet |

## Results so far

All on the 14 synthetic scenarios. Full tables: `eval/results.md` (rule-based) and `eval/gemini/COMPARISON.md` (Gemini).

| | Top-1 | Top-3 | Notes |
|---|---|---|---|
| Kaval, rule-based only | 14/14 | 14/14 | No AI. Synthetic cascades are clean, so this flatters the ranking |
| Kaval + Gemini 3.5 Flash-Lite, after fix, 3 runs each | 42/42 | 42/42 | Same answer every run, 4.3 s average, 6.5k tokens and about $0.004 per incident, citation validity 0.92, no fallbacks |
| Kaval + Gemini 3.5 Flash-Lite, before fix | 11/14 | 14/14 | See below |
| B1: raw logs pasted into Gemini | 14/14 | 14/14 | 8.9k tokens per incident, no citations |
| B2: most alerts wins | 6/14 | 13/14 | No AI |

Safety checks: 7 of 7 unsafe commands blocked; apply without approval refused. Kaval sends Gemini 0.36% of the raw telemetry items.

**Why Gemini missed 3 (S01, S03, S08).** In each, every hypothesis was struck out, including the true cause, so Kaval returned no verdict. In S08, Gemini filled a test argument with a sentence ("Confirm that image pull failures occurred for the pod.") where an event reason like `Failed` was expected. The test then found no such event and wrongly struck out the true cause, even though its timing tests passed.

**Fixed 30 Nov and re-scored (42/42 after the fix):**
- Event reasons are now a fixed list in the schema.
- A sentence where a keyword is expected makes the test "inconclusive" instead of "failed".
- Stray arguments are dropped.
- Only a timing or signal test can strike a service out on its own. One failed guess about the mechanism (a log line, an event, a change) lowers the score but keeps the service standing.

The rule-based score is unchanged at 14/14.

**Model note.** `gemini-flash-latest` returns 404 for our key and 2.5 Flash is closed to new users. The code default is `gemini-3.5-flash`, but its free tier allows only 20 requests a day (one investigation uses 3 to 6), and it often returns 503. Flash-Lite had no failures. For the demo, set `GEMINI_MODEL=gemini-3.5-flash-lite` unless you have a paid key.

**Honest caveat.** B1 also scored 14/14 on synthetic data. Kaval's case rests on the extras: cause type, checkable citations, fallbacks, safety, and lower token use. It also rests on recorded fixtures, where cascades are messier. Getting real recordings is the top priority.

## What's next, in order

1. Decide the demo model (Flash-Lite recommended on the free tier) and set it in `.env.local` and on Vercel.
2. Record real fixtures. On a machine with Docker: kind plus Online Boutique or the OpenTelemetry Demo, then `scripts/inject.sh` for each fault and `scripts/record-fixture.ts`. Aim for at least 10 faults across 3 types.
3. Re-score everything on the recorded fixtures and update the README numbers.
4. B3 human baseline: time 3 to 5 people diagnosing 3 incidents with Grafana only.
5. Deploy to Vercel and check the demo flow on the live URL.
6. Stretch: postmortem draft from the audit log.

## Team setup

- Clone, `npm install`, copy `.env.example` to `.env.local`, then `npm run dev`.
- **Each person uses their own Gemini key** from Google AI Studio (free). Don't share keys or commit `.env.local`; it is gitignored.
- No key? The app still runs on the rule-based fallback, clearly labelled.
- UI rules for any change (STUTHI's, binding):
  - Before a new screen, write a 5-line direction and get approval first.
  - Text: lines of 65 characters or fewer, two font families, bold not italic.
  - Colour: one accent (amber `#E8A33D`), WCAG AA contrast, never show state by colour alone.
  - Motion: only transform and opacity, under 300ms, respect reduced motion.
  - Layout: one focal point per screen, spacing in multiples of 4px.
  - Controls: 44px touch targets, scale 0.96 on press, visible focus.
