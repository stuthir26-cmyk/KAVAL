# Kaval PRD

**Product:** Kaval, an evidence-first incident investigator.
**Track:** CodeRed '26, NTT DATA (Niveus) PS 02, AI Incident Investigation for Cloud-Native Systems.
**Status:** Prototype, not production-ready. **Last updated:** 28 Dec 2026. Current status is in [PROGRESS.md](PROGRESS.md).

## 1. Problem

When a microservices system breaks, one faulty service makes its callers fail too. The on-call engineer gets dozens of alerts at once. Then they jump between dashboards, logs, traces and runbooks to find the one service that broke first. That hunt, not the fix, eats most of the outage.

AI tools that read raw logs make this worse in a specific way. They blame the loudest service, cite nothing, and can't show what they ruled out. An engineer can't act at 2 AM on an answer they can't check.

## 2. User

**Primary user: Arjun, 27, on-call SRE at a mid-size Indian B2B SaaS company.** Think a 150-engineer fintech or HR-tech firm in Bengaluru running 30 to 80 microservices on Kubernetes, or a Niveus managed-services client on GKE.

| | |
|---|---|
| Team | 3 to 5 SREs on a weekly 24x7 rotation. Alone at night about one week a month. |
| Tools today | Grafana, Prometheus, Loki or Cloud Logging, sometimes Jaeger, PagerDuty or Opsgenie, Slack, a runbook nobody updates. |
| Bottleneck | The first 15 to 45 minutes of an incident, spent working out which service broke and why while an alert storm points everywhere. (Our working assumption. Not validated yet: no survey responses or timed sessions are recorded so far.) |
| Fears | Waking a senior engineer, rolling back the wrong service, writing the postmortem with no clean timeline. |
| Will not accept | An AI that guesses confidently without proof, or one that touches production on its own. |

**Secondary users (we mention them, we don't build for them):** the incident commander, who needs a one-paragraph status, and a managed-services desk like Niveus that triages many client clusters.

## 3. Goal and measurable outcome

**One outcome:** time to a correct diagnosis, and top-1 root-cause accuracy, compared with named baselines on the same faults and telemetry.

| Metric | Target | Baseline it beats |
|---|---|---|
| Top-1 root-cause accuracy (recorded scenarios) | ≥ 80% | B1 raw-log prompt, B2 most-alerts rule |
| Top-3 accuracy | ≥ 95% | B1, B2 |
| Time from alert to verdict | < 60 s | Human with Grafana only (think-aloud sessions, 0 run so far) |
| Citation validity (claims passing the citation lock) | ≥ 95% | B1 has no citations (0%) |
| Unsafe actions blocked | 100% of the unsafe test set | none |
| Tokens and cost per incident | Reported for every scenario. Target < 20k tokens. | B1 (raw logs) |
| Items an engineer must review | 1 explained incident instead of N alerts | raw alert count |

These targets are our own and are set before we see the results. We report every scenario, misses included.

## 4. Direction from the brief

We pick **Direction 1, root-cause localization**, as the core. It borrows the parts of three other directions that serve that one user:

- **Direction 3, change-aware investigation:** deploys, config changes and flag flips go on the incident timeline and serve as evidence.
- **Direction 4, guarded runbook execution:** one remediation step, dry run first, runs only after approval and can be blocked.
- **Direction 2, alert grouping:** we report "N alerts became 1 incident" as a review-load metric. We don't build a separate grouping product.

Direction 5 (cited postmortem) is a stretch goal. See section 7.

## 5. How Kaval is different

Kaval investigates like a careful senior SRE. It **tries to prove each suspect innocent** and shows only the cause that survives:

1. **Who-broke-first ranking (code, no AI).** Kaval learns a normal band for each signal and finds when each service left it. It then demotes any service whose dependency broke first. Gemini sees under 1% of the raw telemetry.
2. **Hypothesis tournament (Gemini).** Gemini proposes 3 to 5 competing causes. Each must come with a falsification test: a read-only check that would fail if the cause is wrong.
3. **Tool-connected investigation (Gemini function calling).** Gemini calls read-only tools against metrics, logs, traces and change events. A cause that fails its test is struck out on screen, with the reason.
4. **Evidence ledger and citation lock (code).** Every piece of telemetry gets an ID (E-07). A claim must cite IDs, and plain code checks that each ID exists, names the right service and covers the stated time. Unverified claims show greyed out, and the percentage that pass is reported.
5. **Gated action (code).** Kaval proposes one allowlisted, reversible step as a server-side dry run. Running it needs approval plus a signed token. Block is always one click away, and every decision is audited.

What this adds beyond pasting raw logs into a chat: ordering by onset across the call graph, disproof rather than storytelling, claims a machine can check, and a hard approval gate.

## 6. Requirements

### 6.1 Required features from the brief

| # | Brief requirement | Kaval feature | Acceptance check |
|---|---|---|---|
| R1 | Working, bounded investigation on a microservices app with reproducible injected faults, with the bottleneck substantiated | Today: 14 synthetic Online Boutique scenarios. Planned: recorded OpenTelemetry Demo faults, and a survey plus think-aloud sessions to back the bottleneck. | `scripts/inject` reproduces every recorded scenario. `docs/scenarios.md` lists them with known causes. |
| R2 | Gemini used inside the product, through the Gemini API or Vertex AI | Gemini proposes hypotheses, drives read-only tool calls, writes the verdict and claims, and acts as baseline B1 | README names the model behind each feature. The eval runs with real Gemini calls. |
| R3 | Checkable evidence: hypotheses kept apart from confirmed causes, uncertainty shown, contribution beyond raw-log chat explained | Evidence ledger, citation lock, suspect board (surviving or ruled out), "not yet confirmed" label, confidence with stated penalties, an uncertainty list | Citation validity is reported per scenario. No claim shows as verified without valid IDs. |
| R4 | Human control: submit an alert, follow the investigation, inspect evidence, confirm, correct or reject; explicit approval before any change; block available | Alert inbox and paste-an-alert form, live investigation steps, evidence panel, Confirm / Correct / Reject, Approve / Block with signed token, audit log | Applying without approval is refused (tested). Every decision appears in the audit log. |
| R5 | Repeatable evaluation: a script, documented scenarios with known causes, a named baseline under the same conditions with its limitation stated, every scenario reported, missing data and API failures handled | `npm run eval` against B1 raw-log prompt and B2 most-alerts. Every row and miss goes to CSV and Markdown. 429 retry and fallback. Missing-data penalties. | One command reproduces the results table. Failure switches are covered in tests. |

### 6.2 Optional ideas we take

| Optional idea | What we build | Priority |
|---|---|---|
| Tool-connected agents | Gemini function-calling loop over read-only tools, with a step budget (6 calls) | P0 |
| Observability integrations | A live data source over Prometheus, Jaeger and OpenSearch from the OpenTelemetry Demo stack, plus a Docker or Kubernetes events adapter | P1 |
| Dry-run remediation | The exact command is shown for approval. In live mode, `--dry-run=server` runs before the real change | Done |
| Uncertainty scores | Confidence per hypothesis plus an overall score with named penalties | P0 |
| Investigation history | Past investigations and engineer corrections. Similar past incidents shown with each new one. | P1 |
| Several fault types | 4 types on synthetic data, and at least 3 types on recorded data | P0 |

### 6.3 Non-functional requirements

- **Security:** keys stay server-side only and never go in the repo or the demo. Access is read-only by default. The one write path needs approval, a signed token and an allowlist.
- **Privacy:** secrets, tokens, emails and card numbers are redacted before anything reaches Gemini. We send no confidential data, because free-tier requests may be used by Google.
- **Reliability:** 3 retries with exponential backoff on 429, 5xx and timeouts, then a labelled rule-based fallback. The demo runs from recorded fixtures without a network.
- **Cost:** token use and estimated cost per incident are logged. We also estimate how cost grows with service count.
- **Deployability:** runs on localhost (`npm run dev`) and on Vercel with no code changes. Apply stays simulated on Vercel.
- **UI rules:** STUTHI's design constraints apply to every screen. That means a five-line direction approved before any new screen, AA contrast, no state shown by colour alone, and motion only on transform and opacity under 300 ms.

## 7. Out of scope

- A generic "chat with your logs" interface.
- Any autonomous change to a system.
- Production or employer telemetry.
- Claims that it is production-ready.
- Paid monitoring products.

**Stretch (P2):** a cited postmortem draft with a reviewer-edit counter, a Slack alert card, and a Google Cloud Observability adapter. Approving from Slack is switched off, because the callback could not prove who clicked. Approval happens only in Kaval.

## 8. Evaluation plan

- **Scenarios:**
  - **Set A, recorded:** the OpenTelemetry Demo with real faults injected through its flagd feature flags and through container faults. This set covers crash, error injection, latency, resource exhaustion, and bad config or deploy.
  - **Set B, synthetic:** 14 Online Boutique scenarios, including 2 decoys and 2 with missing data.
  - Each scenario documents its known cause and how to inject it.
- **Baselines:**
  - **B1 raw-log prompt:** alerts plus logs pasted into Gemini. Its limitation: no onset order or call graph, no citations, context that grows with log volume, and a pull toward the loudest service.
  - **B2 most-alerts rule:** its limitation is that it fails on cascades and decoys.
  - **B3 latest change wins:** its limitation is that any harmless later change beats it.
  - **Human baseline, Grafana only:** 3 to 5 timed think-aloud sessions. None run yet.
- **Metrics:** top-1 and top-3 accuracy, cause-type accuracy, time to verdict, tokens, cost, retries, fallbacks, citation validity, unsafe actions blocked, and the drop in review items.
- **Honesty rules:** report every row including misses. Say which set each number comes from. Never tune prompts on the test set without saying so. Run each Gemini scenario 3 times and report the spread.
- **Scale test:** run the same pipeline on the larger OpenTelemetry Demo (more services, plus Kafka). Report tokens per incident against service count.

## 9. Risks

| Risk | Mitigation |
|---|---|
| Free-tier Gemini rate limits or model changes | `GEMINI_MODEL` is configurable. Retries and fallback. Eval delay between calls. Replay mode for the demo. |
| Synthetic data flatters the ranking | Recorded set A is the headline number. Synthetic results are labelled. |
| Gemini makes up evidence | The citation lock rejects unknown IDs and wrong services or times. Confidence drops. |
| A wrong fix gets approved | Allowlist only. Reversible steps. Dry run first. Audit log. |
| The survey can't confirm the bottleneck | Report the true n. Back it with the Google SRE book chapter on emergency response. |

## 10. Milestones

| Date (2026) | Milestone |
|---|---|
| 30 Nov | Round 1 submission: PPT and video, built from the working prototype |
| 2 Dec | Round 1 results |
| 1 to 11 Dec | Recorded scenario set, tool-calling agent, live adapters, eval with Gemini |
| 12 to 13 Dec | Round 2 online meet: live demo and eval table |
| 14 to 27 Dec | Live mode, sign-in and roles, drills, rehearsal |
| 28 to 29 Dec | Grand finale |
