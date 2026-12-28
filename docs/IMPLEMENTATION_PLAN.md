# Kaval implementation plan

> Written on 30 Nov 2026 and kept as history. For current status see [PROGRESS.md](PROGRESS.md).

This plan turns the [PRD](PRD.md) into work items. Each item lists the files it touches and the check that marks it done. Work runs in order inside each phase. Phases 1 and 2 can overlap.

## Where we are (30 Nov 2026)

| Area | State |
|---|---|
| Next.js app and API routes; localhost and Vercel build | Done |
| Who-broke-first ranking, evidence ledger, citation lock | Done |
| Gemini hypotheses and verdict, 429 retry and rule-based fallback | Done. **The Gemini path has not been scored yet**, because no API key was available. |
| Approve and Block with signed token, allowlist, audit log | Done |
| Eval script with baselines B1 and B2 | Done. The rule-based path scores 14/14 against B2's 6/14, but on synthetic data only. |
| 14 synthetic Online Boutique scenarios | Done, labelled synthetic |
| Investigation screen (reviewed: de-AI, polish, teardown, palette, motion) | Done |

The main gaps are scoring the Gemini path, real recorded telemetry, a true tool-calling agent, live observability adapters, and investigation history.

## Architecture

```
            ┌───────────────── TelemetrySource ─────────────────┐
alert ──►   │ FixtureSource (replay JSON)   LiveSource (Prom +   │
            │                               Jaeger + OpenSearch  │
            │                               + docker/k8s events) │
            └──────────────┬─────────────────────────────────────┘
                           ▼
          analysis.ts  who-broke-first ranking (code)
                           ▼
          ledger.ts    evidence ledger E-01… (code, redacted)
                           ▼
          agent.ts     Gemini function-calling loop (≤ 6 tool calls)
                       tools.ts: onset_order, metric_anomalous, logs_match,
                                 recent_change, k8s_event, get_trace
                           ▼
          investigate.ts  verdict + claims (Gemini) → validate.ts citation lock
                           ▼
          actions.ts   allowlisted dry-run step → approval token → audit
                           ▼
          store.ts     history + corrections → similar past incidents
```

## Phase 1: close the gaps in what's built (P0)

| # | Work | Files | Done when |
|---|---|---|---|
| 1.1 | **Dataset-aware topology.** Each telemetry window carries its own call graph, so the OpenTelemetry Demo and Online Boutique both work. | `types.ts`, `topology.ts`, `analysis.ts`, `tools.ts`, `validate.ts` | Both datasets investigate correctly |
| 1.2 | **Recorded scenario set A.** Run the OpenTelemetry Demo with Docker Compose. Inject real faults through flagd flags and container faults. Record a 15-minute window per scenario from Prometheus, Jaeger, OpenSearch and Docker events. | `scripts/otel/*`, `src/fixtures/otel/*` | At least 10 recorded faults across at least 3 types, with provenance on each |
| 1.3 | **Gemini tool-calling agent.** Gemini calls read-only tools through function calling, under a step budget. The tool results become ledger evidence. | `agent.ts`, `investigate.ts`, `tools.ts` | The agent runs on every scenario. The tool trace shows in the UI. |
| 1.4 | **Per-hypothesis uncertainty.** Each hypothesis gets a score from tests passed, failed and inconclusive. | `investigate.ts`, UI board | Scores show on the suspect board |
| 1.5 | **Score the Gemini path.** `npm run eval` with `GEMINI_API_KEY` and `--repeats 3`, giving mean and spread. | `scripts/eval.ts` | The results table includes Gemini runs on both sets |
| 1.6 | **Paste-an-alert input.** Accept an Alertmanager JSON or plain text alert and match it to a telemetry window. | `api/investigate`, UI | A pasted alert starts an investigation |

## Phase 2: optional ideas (P1)

| # | Work | Files | Done when |
|---|---|---|---|
| 2.1 | **LiveSource adapters** for the Prometheus HTTP API, the Jaeger query API, OpenSearch logs, and Docker or kubectl events. Read-only. | `lib/sources/live.ts` | A live investigation runs against the local OpenTelemetry Demo |
| 2.2 | **Investigation history and similar incidents.** Store verdicts and corrections, then surface the closest past incidents by service and signal pattern. | `store.ts`, `api/history`, UI | A correction made on one incident shows on a similar one |
| 2.3 | **Scale test.** Tokens and time against service count, from the 11-service synthetic set to the larger OpenTelemetry Demo. | `scripts/eval.ts` | A table in `eval/` |
| 2.4 | **B3 human baseline.** A think-aloud protocol with a timing sheet. | `docs/b3-protocol.md` | 3 sessions logged (team task) |

## Phase 3: stretch (P2)

- A cited postmortem draft with a reviewer-edit counter (Direction 5).
- A Slack card with Approve and Block.
- A Google Cloud Observability adapter.

## Rules every change follows

- **UI:** any new screen needs STUTHI's five-line direction approved before code. New parts of the existing screen follow the same tokens and checks: AA contrast, no state shown by colour alone, 44px targets, motion only on transform and opacity under 300 ms, and reduced motion honoured.
- **Honesty:** synthetic and recorded results are never mixed in one number. Misses are reported, and the Gemini call is never faked.
- **Safety:** tools are read-only. No credentials go in the repo. Redaction runs before every Gemini call.
- **Deploy:** everything builds on Vercel. Live adapters are off unless their environment variables are set.

## How to run

```bash
npm install && cp .env.example .env.local   # add GEMINI_API_KEY
npm run dev                                   # http://localhost:3000
npm run eval -- --repeats 3                   # results in eval/
bash scripts/otel/up.sh                       # OpenTelemetry Demo (Docker), for recording or live mode
```
