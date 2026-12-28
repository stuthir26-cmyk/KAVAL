# Kaval: work progress

CodeRed '26, NTT DATA (Niveus) Track, PS 02: AI Incident Investigation.
Owner: STUTHI. Last updated 28 Dec 2026.

## Update (28 Dec 2026)

- New landing page, `/workspace`, `/login`, interactive service map and collapsible incident sidebar.
- Checking live mode found five issues. Four are fixed below. Still open: no sign-in on the investigate and audit routes. The list is in the README under "Limitations and known failures".

- Fixed: Kaval only offers to reverse a change that is still active, is not a correction, and came at most 10 minutes before the trouble (tested; the fixes for all 14 replay incidents are unchanged).
- Fixed: undo after a scaling fix now restores the earlier copy count. It is not offered when that would be 0 copies or change nothing (tested).
- Fixed: two approvals at the same moment can no longer both go through. The first locks the incident; the second is refused, and a refused fix releases the lock (tested).
- Fixed: Kaval no longer reports "Recovered" when Prometheus returns an error or no data. Only real readings count (tested in `npm run test:live`).

## Live prototype for the finale (26 Dec 2026, evening)

Built from Daivik's finale plan. Runbook: `deploy/finale/README.md`.

1. **Live data repairs**, one automatic test each (`npm run test:live`): healthy services report 0% errors instead of nothing; a "no copies running" signal, so a switched-off payment is blamed and not checkout; the shop's log field names; its restart, CPU, memory and copies metric names; metrics every 15 s; exact service names (valkey-cart is never cart); one query per metric for all services. Window is now 10 minutes, and "traffic dropped" is no longer a signal in live mode.
2. **Change watcher** every 5 s, with old and new values and revision numbers. Fixes are the exact undo (`--to-revision`) or restoring copies. Kaval's own fixes are marked and never suspected.
3. **Incident loop:** Alertmanager webhook with a shared secret, repeat alerts folded, investigation starts by itself after 45 s, states from open to recovered, everything saved to disk.
4. **Real fix:** Kaval in the cluster with a restricted account (no delete, no secrets, one namespace), refuses stale fixes, trial run first, recovery after 60 s normal, offer to undo after 3 minutes.
5. **Sign-in:** named access codes with viewer and approver roles; names in the audit log come from the sign-in; approvals expire after 10 minutes and work once; Slack approvals off; live mode refuses to run without `KAVAL_SECRET`.
6. **Live view** above the replay list (approved direction): state strip with times, Approve button that sticks to the bottom on a phone, evidence linked to Grafana and Jaeger, error rate falling to "Recovered in X".
7. **Drills** L1–L5 + email decoy (`drills/drill.sh`), drill runner (`npm run drills`), live results report (`npm run eval:live`), and a "latest change wins" baseline (B3): 10/14 on the synthetic set.

Tested here end to end on a local k3s cluster with a stand-in shop and mock monitoring: payment named with the decoy ignored, approved on a phone, real scale applied by the restricted account, recovered 20 s after the fix, second approval refused, viewer refused, cluster refused a delete. Not yet run: the real OTel Demo on the demo laptop (Gate 1), tuning L3 and L4, and the overnight live eval.

## Earlier update (26 Dec 2026, before the finale)

Live at https://kaval-six.vercel.app (deploys from `main`).

1. **Judge mode.** Demo menu → Judge mode. The viewer picks the broken service with the chart hidden, presses Investigate, and a "You vs Kaval" table shows both picks, both times and the known cause. S04 and S07 work best, because the loudest service is not the cause.
2. **Log-volume eval** (`npm run eval:volume`, results in `eval/volume.md` and `eval/volume.svg`). At 20x logs (~4,250 lines), pasting raw logs into Gemini (B1) needs ~122k tokens, gets cut to the newest lines, and loses the broken service's first error in 7 of 7 incidents that log one. Kaval sends the same ~2.5k-token evidence ledger at every volume and stays 14/14 (rule-based).
3. **Durable audit log.** Upstash Redis is attached to the Vercel project (`KV_REST_API_URL`, `KV_REST_API_TOKEN`). Confirms, corrections, rejections, approvals and blocks now persist and are shared; the Audit log tab says "Saved to the team database".
4. **Fixes.** Evidence tags no longer overlap long test names. The fix box header now reads Approved / Blocked / simulated run done. Earlier (13 Dec): the "Investigation not found" error on Approve is gone, and red/green/blue status colours were added.

Still open: recorded fixtures from a real cluster, B3 human-baseline sessions.

## Where things stand

The app runs end to end on localhost on replayed incidents, with or without a Gemini key. It is deployed at https://kaval-six.vercel.app. Live mode has run on a local k3s cluster with a stand-in shop, not yet with the full OTel Demo.

| Area | Status |
|---|---|
| Product docs (PRD, implementation plan, description, B3 protocol, individual plans) | Done, in `docs/` |
| Who-broke-first ranking, evidence ledger, citation lock | Done |
| Gemini hypotheses with falsification tests | Done, scored with Flash-Lite (see below) |
| Gemini tool-calling round (up to 6 extra read-only tests) | Done, part of the Gemini run |
| Rule-based fallback on no key, 429 or timeout, with retries | Done |
| Gated fix: dry run, approve or block, signed token, allowlist, audit log | Done (simulated in replay, real in live mode) |
| Engineer decision: confirm, correct or reject, saved to history ("Seen before") | Done |
| UI: incident list, "How it spread" lane chart, verdict, suspects, fix, evidence drawer, provenance badges | Done, updated 30 Nov |
| Paste-an-alert input + Alertmanager/plain-text auto-matching | Done |
| LiveSource (`PROM_URL`, `LOKI_URL`, `OPENSEARCH_URL`, `JAEGER_URL`) & GCP stretch adapters | Done (live adapters run on local k3s with mock monitoring; the GCP adapter is not used by any investigation yet) |
| OTel Demo stack scripts (`scripts/otel/`) & recorder (`scripts/record-fixture.ts`) | Done (ready for Docker host) |
| Stretch: cited postmortem draft (with reviewer-edit counter) & Slack alert card | Done (approving from Slack is switched off) |
| Eval script with baselines, `--repeats`, `--only`, `--no-gemini` | Done |
| 14 scenarios (12 faults across 4 types, 2 decoys, 2 with missing data) | Done, **synthetic** |
| Recorded fixtures from a real app | **Not run yet.** Needs a machine with Docker/`kind` (`docker`/`kubectl` unavailable here) |
| Live apply against a cluster | Done on local k3s with a stand-in shop. Not run yet with the full OTel Demo |
| Human baseline (Grafana-only timing) | Protocol ready (`docs/b3-protocol.md`); 0 of 3–5 sessions run yet |

## Results so far

All on the 14 synthetic scenarios. Full tables: `eval/results.md` (rule-based) and `eval/gemini/COMPARISON.md` (Gemini).

| | Top-1 | Top-3 | Notes |
|---|---|---|---|
| Kaval, rule-based only | 14/14 | 14/14 | No AI. Synthetic cascades are clean, so this flatters the ranking |
| Kaval + Gemini 3.5 Flash-Lite, after fix, 3 runs each | 42/42 | 42/42 | Same answer every run, 4.3 s average, 6.5k tokens and about $0.004 per incident, citation validity 0.92, no fallbacks |
| Kaval + Gemini 3.5 Flash-Lite, before fix | 11/14 | 14/14 | See below |
| B1: raw logs pasted into Gemini | 14/14 | 14/14 | 8.9k tokens per incident, no citations |
| B2: most alerts wins | 6/14 | 13/14 | No AI |
| B3: latest change wins | 10/14 | – | No AI |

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

1. Fix the known live-mode issues above, each with a test.
2. Run live mode against the full OTel Demo (`deploy/finale/README.md`), then the drills.
3. Record those runs, score them with `npm run eval:live`, and add the numbers in their own table.
4. Human baseline: time 3 to 5 people diagnosing 3 incidents with Grafana only.
5. Connect Google Cloud logs, metrics and traces to investigations.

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
