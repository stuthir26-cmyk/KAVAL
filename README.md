# Kaval

**Phase 2** · [Follow the live demo script](demo.md) or [review the Atlas Travel setup and architecture](docs/PHASE2.md). Run locally with Node 24, Git and `npm run phase2`.
 
**Find the cause. Show the evidence.** Kaval is an incident investigator for on-call SREs. It works the way a careful senior engineer does: it lists the suspect services, tries to prove each one innocent, and shows only the cause that survives. Every claim links back to a raw log line, metric window, trace span, Kubernetes event or change record. Nothing changes in the system until an engineer approves it.

Built for CodeRed '26, NTT DATA (Niveus) Track, PS 02: AI Incident Investigation for Cloud-Native Systems.

> Prototype. Not autonomous and not production-ready. The public demo replays synthetic incidents, labelled on screen, and applying a fix there is simulated.

## Who it is for


One user: the on-call SRE at a mid-size company running 30 to 80 microservices on Kubernetes. One bottleneck: the early part of an incident (we assume 15 to 45 minutes, not yet validated), spent working out which service actually broke while an alert storm points everywhere. One outcome we measure: top-1 root-cause accuracy and time to diagnosis, compared with named baselines.

## How it works




```
alert ─► collect 15-min window ─► who-broke-first ranking (code) ─► evidence ledger E-01…
      ─► Gemini: 3–5 hypotheses, each with a falsification test
      ─► read-only tools run the tests (code) ─► failed hypotheses struck out
      ─► Gemini: verdict + claims citing ledger IDs
      ─► citation lock (code) checks every ID, service and timestamp
      ─► confidence with explicit penalties ─► one proposed dry-run action
      ─► engineer: confirm / correct / reject, approve / block ─► audit log
```

1. **Who-broke-first ranking** (`src/lib/analysis.ts`, no AI). It learns a normal band per signal from the first 6 minutes, finds when each service left it, and demotes any service whose dependency broke first. Gemini then reads under 1% of the raw telemetry items (0.36% across the 14 scenarios) instead of all of them.
2. **Hypothesis tournament** (`src/lib/investigate.ts`, Gemini). Gemini proposes competing causes. Each one must name a test that would *fail* if it is wrong. Kaval also adds an `onset_order` test to every hypothesis, so a victim service gets struck out.
3. **Evidence ledger and citation lock** (`src/lib/ledger.ts`, `src/lib/validate.ts`). Gemini can cite only ledger IDs. Plain code rejects any claim that cites a missing ID, names a service no cited item is about, or states a time outside the cited window. Rejected claims show greyed out as "unverified", and the citation validity percentage is reported.
4. **Gated action** (`src/lib/actions.ts`). Kaval proposes one runbook step as `kubectl … --dry-run=server`. Approval returns a signed token, and the apply endpoint refuses anything without one. An allowlist blocks dangerous commands even after approval. By default "apply" is a labelled simulation. A real apply happens only on your own machine with `KAVAL_ALLOW_APPLY=true`.

## Where Gemini is used, and which model

| Feature | Model | File |
|---|---|---|
| Hypotheses + falsification tests | `GEMINI_MODEL` (default `gemini-3.5-flash`) | `src/lib/investigate.ts` |
| Tool-calling round: up to 6 read-only checks | same | `src/lib/agent.ts` |
| Verdict + cited claims + uncertainty | same | `src/lib/investigate.ts` |
| Baseline B1 (raw-log prompt) | same | `src/lib/baselines.ts` |

We call Gemini through the Gemini API with the official `@google/genai` SDK and JSON-schema structured output. Check current model names and free-tier limits in Google AI Studio, and set `GEMINI_MODEL` to match.

**Failure handling.** On 429, 408, 5xx or timeout, Kaval retries 3 times with exponential backoff and jitter. After that it falls back to the rule-based ranking with a clear banner, and confidence is capped at 50%. A missing key fails fast. The UI has switches to simulate a 429 and to drop traces or logs, so judges can watch both paths.

**Missing data.** A missing source is listed in the verdict, each one cuts confidence by 20%, and a test that needs it is marked inconclusive instead of ruling a hypothesis out.

## Workspace and sign-in

Open `/` for three playable examples, `/workspace` for the incident list or `/workspace?incident=S04` to share a replay. The service map shows calls from caller to dependency. The first abnormal signal and Kaval's eventual verdict have separate labels. Alert counts accumulate through the selected sample. The bars under the map show alerts per sample. The highlighted nodes show which services have crossed a threshold so far. Use Lanes to see the original chart.

Toggle the incident list with **Incidents** or **Ctrl+B** (**⌘B** on Mac). The browser remembers the desktop layout. Press **/** to search by ID, title or alerting service. Use **↑** and **↓** to move between matches, **Enter** to open one and **Esc** to clear the search. On phones, the list closes when you choose an incident.

Select a service to inspect error rate, p95 latency and onset time. Use the speed control to cycle between normal, double and half speed. The link icon beside the replay date copies the incident, selected service, view and timeline sample. Alert drafts stay in the current tab and are separate for each incident. After an investigation, expand its evidence to inspect the findings. The live sheet uses the snapshot saved with an investigation. If no snapshot is available, the map offers a retry without interrupting the live controls.

Public replays remain available without a session. The `/login` page uses the existing team access codes and signed session cookie. Configure `KAVAL_ACCESS_CODES` with comma-separated `name:role:code` entries and set a private `KAVAL_SECRET` in the server environment. Use a unique code per person. Roles are viewer and approver. Without configured codes the page directs visitors to the replay demo. See [the live runbook](deploy/finale/README.md) for cluster setup. No live permissions are granted by replay access.

## Run locally

```bash
npm install
cp .env.example .env.local      # add GEMINI_API_KEY
npm run dev                     # http://localhost:3000
```

It works without a key too: you get the rule-based fallback, clearly labelled.

**Team:** each person creates their own free Gemini key in Google AI Studio and puts it in their own `.env.local`. Don't share keys or commit them. Progress and next steps are in [docs/PROGRESS.md](docs/PROGRESS.md).

## Evaluation

```bash
npm run eval                    # Kaval (Gemini) vs B1 raw-log prompt vs B2 most-alerts
npm run eval -- --no-gemini     # no key needed: rule-based Kaval vs B2
npm run eval -- --only S07,D1
```

### Results so far

Measured on the original 14 **synthetic** scenarios. Seven of them remain in the app, so a new run scores 7. Full table and misses: [eval/gemini/COMPARISON.md](eval/gemini/COMPARISON.md).

| | Correct service | Notes |
|---|---|---|
| Kaval + Gemini 3.5 Flash-Lite, 3 runs each | 42/42 | 4.3 s, about $0.004 per incident, citation validity 0.92. It was 11/14 before we fixed how tests handle bad arguments |
| Kaval, rules only | 14/14 | No AI |
| B1: raw logs pasted into Gemini | 14/14 | No citations |
| B3: latest change wins | 10/14 | No AI |
| B2: most alerts | 6/14 | No AI |

Kaval does not beat B1 on accuracy here. What it adds is evidence you can check, causes ruled out by tests, and approval before any change.

The eval script writes `eval/results.csv`, `eval/results.md` and `eval/results.json`, with every scenario including misses. It reports top-1, top-3, cause type, citation validity, tokens, estimated cost, time, fallbacks, unsafe commands blocked, and whether apply without approval is refused.

**Baselines and their limits**
- **B1 raw-log prompt:** paste alerts and logs into Gemini and ask for the cause. It has no call graph or onset order and no citations, its context grows with log volume, and it tends to blame the loudest service.
- **B2 most alerts:** the service with the most alert firings is the cause. It fails on cascades and decoys, where callers or a noisy neighbour alert more than the broken service.
- **B3 latest change wins:** the service with the newest change before the first alert. A one-line rule a judge may suggest. It gets 10 of 14 synthetic incidents right; on live drills the email decoy (a harmless broken release 30 s after the fault) is always the newest change.
- **Human baseline:** time taken by practitioners using only Grafana. No sessions run yet; the protocol is in `docs/b3-protocol.md`. It is not in the script.

### Log volume: where pasting logs into an LLM breaks

```bash
npm run eval:volume              # deterministic, no key needed
npm run eval:volume -- --gemini  # also asks Gemini for B1 and Kaval answers
```

Measured on the original 14 incidents, with each one's logs multiplied 1x to 50x by ordinary INFO traffic. Results in [eval/volume.md](eval/volume.md).

![Tokens and visibility as log volume grows](eval/volume.svg)

At 20x (about 4,250 lines, a quiet 15-minute window for a real cluster), B1's prompt would need about 122k tokens, so it is cut to the newest lines and loses the broken service's first error in 7 of 7 incidents that have one. Kaval sends the same 13-item evidence ledger (about 2.5k tokens of telemetry) at every volume and stays 14/14 (rule-based run).

## Live mode: a real cluster, a real alert, a real fix

For the finale Kaval also runs inside a Kubernetes cluster next to the OpenTelemetry Demo
shop. One install script sets it all up: `deploy/finale/install.sh`. The runbook is in
[deploy/finale/README.md](deploy/finale/README.md).

1. Prometheus fires a real alert. Alertmanager sends it to Kaval with a shared secret.
2. Kaval waits about 45 s for data, then investigates by itself. Nobody clicks anything.
3. Kaval's change watcher (every 5 s) knows what changed, with old and new values and
   revision numbers, so the fix is the exact undo, or restoring the number of copies.
   A code fault with no recorded change gets no fix: Kaval hands over to a person.
4. A signed-in approver taps Approve on their phone. Kaval refuses a stale fix, runs a
   server-side trial, then applies it with a restricted account that cannot delete
   anything or read secrets.
5. Kaval follows the error rate and marks the incident recovered after 60 s of normal.

Viewers can see everything; only approvers can approve. Approvals expire after 10 minutes
and are meant to work once (see the known issues below). Live mode refuses to start without `KAVAL_SECRET`. Approving from Slack
is switched off. Five drills (`drills/drill.sh`) and an email decoy test it, and
`npm run drills` plus `npm run eval:live` record and score the runs.

## Judge mode

Open **Demo → Judge mode**. On each incident the chart stays hidden and the viewer picks the service they think broke first. Then Kaval investigates, and a "You vs Kaval" table shows both picks, both times and the known cause.

## Scenarios and data provenance

See [docs/scenarios.md](docs/scenarios.md). There are 6 faults across 4 types (crash, latency, bad config or deploy, resource exhaustion) plus 1 decoy. Use **Demo → drop traces** to see how a missing data source is handled. The current fixtures are **synthetic**, generated by `scripts/gen-fixtures.ts` from a model of Online Boutique. `scripts/inject.sh` reproduces each fault on your own kind cluster, and `scripts/record-fixture.ts` records a real window in the same format.

## Limitations and known failures

- Synthetic cascades are cleaner than real ones, so the rule-based ranking scores very high on them. That number says little about real clusters. Judge Kaval on recorded fixtures, and on what it adds over the ranking: cause type, falsification and checkable claims.
- Live mode has been run end to end on a local k3s cluster with a stand-in shop and mock monitoring (the build container cannot pull the shop's images). It has not been run against the full OTel Demo yet.
- Known live-mode issues, not fixed yet:
  - Kaval will not offer to reverse an old or already corrected change, but its explanation can still mention one.
  - The investigate and audit routes do not require sign-in in live mode.
- The audit log and history go to Upstash Redis when `KV_REST_API_URL` and `KV_REST_API_TOKEN` are set (Vercel → Storage → Upstash for Redis adds them). Without them they are files under `.kaval/` locally, or temporary per-instance `/tmp` on Vercel, and the browser keeps its own copy.
- The cost box is an estimate in rupees, from Google's paid prices (`src/lib/gemini.ts`) and `USD_TO_INR`. It leaves out calls that failed, and the free tier bills nothing.
- Free-tier Gemini requests may be used by Google, so only synthetic or team-generated telemetry should be sent. Kaval redacts keys, tokens, emails and card numbers first (`src/lib/redact.ts`).

## Safety

- Keys stay server-side in `.env.local` or Vercel env vars. They are never sent to the browser and never committed.
- All investigation tools are read-only. The single write path needs approval and a token, and passes an allowlist.
- Every confirm, correct, reject, approve, block and refused apply is written to the audit log.

## Deploy to Vercel

Import the repo in Vercel. Set `GEMINI_API_KEY`, `GEMINI_MODEL` and `KAVAL_SECRET` (a long random string) as environment variables, then deploy. Apply stays simulated on Vercel. To keep the audit log across visits, add **Storage → Upstash for Redis** (free plan) to the project and redeploy; Kaval picks up its `KV_REST_API_URL` and `KV_REST_API_TOKEN` automatically.

## Our contribution

Everything in `src/` and `scripts/` is our own. We use Online Boutique (Apache-2.0) only as the target app model, and Chaos Mesh manifests for fault injection.
