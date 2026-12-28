# Kaval: Remaining Implementation Plan (3-Person Split)

> Written on 30 Nov 2026 and kept as history. For current status see [PROGRESS.md](PROGRESS.md).

**Created:** 30 Nov 2026  
**Sources reconciled:** `PROGRESS.md`, `docs/PROGRESS.md`, `docs/IMPLEMENTATION_PLAN.md`, `docs/PRD.md`, and current codebase state (`src/`, `scripts/`, `eval/`).  
**Target milestones:** Round 2 live demo & eval table (12–13 Dec 2026) · Grand Finale (28–29 Dec 2026).  
**Individual plans:** [Person 1](PLAN_PERSON_1.md) · [Person 2](PLAN_PERSON_2.md) · [Person 3](PLAN_PERSON_3.md)

---

## 1. Current Baseline (Already Completed vs. Remaining)

Comparing the docs against the codebase as of **30 Nov 2026**, several items from `docs/IMPLEMENTATION_PLAN.md` Phase 1 & 2 are **already implemented**:

| Item | Status in Codebase | Notes |
|---|---|---|
| Core pipeline (`analysis.ts`, `ledger.ts`, `validate.ts`, `actions.ts`) | **Done** | Who-broke-first ranking, citation lock, allowlist, HMAC approval token, audit log |
| Dataset-aware topology (Plan 1.1) | **Done** | `Telemetry.topology` (`types.ts`), `graphOf()` (`topology.ts`) used in `analysis.ts`, `tools.ts`, `investigate.ts` |
| Gemini tool-calling agent (Plan 1.3) | **Mostly done** | `src/lib/agent.ts` (`runAgent`, 4-step budget, 5 tools) wired into `investigate.ts` & `Workspace.tsx`. *Remaining:* optional `get_trace` tool & tuning step budget (4 → 6) |
| Per-hypothesis uncertainty score (Plan 1.4) | **Done** | `Hypothesis.score` computed in `settle()` (`investigate.ts`) and rendered in `Workspace.tsx` |
| Paste-an-alert UI & API field (Plan 1.6) | **Partial** | `alert_text` passes context into `investigate()`, but `/api/investigate` still requires `scenario_id` or full `telemetry` JSON (no standalone alert-to-window matching yet) |
| Investigation history & "Seen before" (Plan 2.2) | **Done** | `pastIncidents()` in `store.ts`, `similar` matching in `investigate.ts`, UI rendering in `Workspace.tsx` |
| 14 synthetic scenarios + rule-based eval | **Done** | 14/14 rule-based; first Gemini Flash-Lite run scored 11/14 before the 30 Nov `tools.ts`/`investigate.ts` fixes |

### What Actually Remains

1. **P0 — Re-score Gemini after 30 Nov fixes (`--repeats 3`)** on the 14 synthetic scenarios (`eval/gemini/`).
2. **P0 — Real cluster setup & Recorded Scenario Set A** (≥ 10 real faults across ≥ 3 fault types with provenance, missing `chaos/` manifests and/or `scripts/otel/*` setup, verified `scripts/record-fixture.ts`).
3. **P0 — Re-score on Set A + Scale test + Update docs** (separate Set A vs Set B reporting in `scripts/eval.ts`, token/time scaling table across service counts).
4. **P0 — Live `kubectl` apply verification & Vercel deployment check** (`KAVAL_ALLOW_APPLY=true` on local cluster + live Vercel URL verification).
5. **P1 — `LiveSource` observability adapters** (`src/lib/sources/live.ts` for Prometheus, Jaeger, Loki/OpenSearch, Docker/`kubectl` events).
6. **P1 — Alert-to-window matching + `get_trace` agent tool + automated failure/safety tests** (standalone Alertmanager JSON/text matching; trace span inspection tool; unit/integration tests for 429/missing-data/safety).
7. **P1 — B3 human baseline & bottleneck validation** (`docs/b3-protocol.md`, 3–5 timed Grafana-only think-aloud sessions, survey + Google SRE book citation).
8. **P2 — Stretch goals** (Cited postmortem draft with reviewer-edit counter, Slack Approve/Block card, Google Cloud Observability adapter).

---

## 2. Team Division (3 People, Minimal File Overlap)

| Role | Focus Area | Primary Files Owned |
|---|---|---|
| **Person 1: Infra & Telemetry Lead** | Docker/`kind` cluster, real fault injection, recording Set A, `LiveSource` adapters, live `kubectl apply` check | `chaos/*`, `scripts/inject.sh`, `scripts/record-fixture.ts`, `scripts/otel/*`, `src/fixtures/recorded/*` (or `otel/*`), `src/lib/sources/live.ts` |
| **Person 2: AI, Eval & Reliability Lead** | Gemini re-scoring (`--repeats 3`), Set A vs Set B eval & scale test, `get_trace` tool, safety/fallback tests, Vercel deploy | `scripts/eval.ts`, `eval/*`, `src/lib/tools.ts`, `src/lib/agent.ts`, `src/lib/investigate.ts`, `README.md`, Vercel config |
| **Person 3: Product, UI & Human Baseline Lead** *(follows STUTHI's UI rules)* | Standalone paste-an-alert matching, Set A/Live UI badges, `docs/scenarios.md`, B3 protocol & sessions, Postmortem stretch | `src/components/Workspace.tsx`, `src/app/api/investigate/route.ts`, `docs/b3-protocol.md`, `docs/scenarios.md`, `docs/PROGRESS.md` |

> **Rule for all 3:** Follow the guardrails in `docs/IMPLEMENTATION_PLAN.md` and `PROGRESS.md`: never mix synthetic and recorded metrics in one number, never commit `.env.local` or keys, keep all investigation tools read-only, and get STUTHI's 5-line direction approval before adding any new UI screen.

---

## 3. Detailed Workstreams by Person

### Person 1 — Infra, Recorded Fixtures & Live Adapters
*Dependency note: Unblocks Set A evaluation for Person 2. Start immediately on a machine with Docker.*

1. **Create missing fault-injection manifests & cluster scripts (P0)**
   - Add the `chaos/` manifests referenced by `scripts/inject.sh` (`redis-latency.yaml`, `payment-latency.yaml`, `shipping-latency.yaml`, `catalog-cpu-stress.yaml`, `currency-latency.yaml`), **or** stand up the OpenTelemetry Demo via `scripts/otel/up.sh` (Docker Compose + `flagd` + container faults) per `docs/IMPLEMENTATION_PLAN.md` item 1.2.
   - Verify Prometheus (with spanmetrics + cAdvisor + kube-state-metrics), Loki or OpenSearch, and Jaeger are reachable locally.
2. **Record Scenario Set A — ≥ 10 real faults across ≥ 3 fault types (P0)**
   - Run `scripts/record-fixture.ts` (adapt PromQL/Loki/OpenSearch/Jaeger queries if using OpenTelemetry Demo) to capture 15-minute windows (`step_s: 15`, `points: 60`) with real `topology`, `source: "recorded: ..."`, `provenance`, and `inject` commands.
   - Cover at least 3 fault types from: `crash`, `latency`, `bad_config`, `bad_deploy`, `resource_exhaustion`, plus at least 1 decoy and 1 missing-source recording if feasible.
   - Export recorded fixtures under `src/fixtures/recorded/` (or `src/fixtures/otel/`) and register them in `src/fixtures/index.ts` cleanly separated from Set B (`synthetic`).
3. **Verify live `kubectl` apply end-to-end (P0)**
   - Run the app locally with `KAVAL_ALLOW_APPLY=true` against the `kind` cluster.
   - Verify `src/app/api/action/apply/route.ts` runs `--dry-run=server`, executes the allowlisted `kubectl` command only with a valid HMAC token, recovers the injected fault, and records to `.kaval/audit.jsonl`.
4. **Build `LiveSource` read-only adapters (P1)**
   - Implement `src/lib/sources/live.ts` exporting a `collectLiveTelemetry(opts)` helper returning the `Telemetry` interface from Prometheus HTTP API (`PROM_URL`), Jaeger (`JAEGER_URL`), Loki/OpenSearch (`LOKI_URL` / `OPENSEARCH_URL`), and `kubectl get events` / Docker events.
   - Ensure missing env vars fail gracefully into `telemetry.missing` and never break Vercel builds (`LiveSource` is off unless env vars are set).
5. **Stretch (P2, if time permits):** Google Cloud Observability read-only adapter (Cloud Monitoring / Logging / Trace) under `src/lib/sources/gcp.ts`.

**Person 1 Done When:**
- ≥ 10 recorded scenarios in `src/fixtures/` pass schema validation and load in the UI with `recorded` provenance.
- `KAVAL_ALLOW_APPLY=true` successfully dry-runs and heals at least 1 real fault on `kind`.
- `src/lib/sources/live.ts` pulls a live 15-minute window from the local stack.

---

### Person 2 — AI Evaluation, Agent Tooling, Testing & Deployment
*Can start Day 1 in parallel with Person 1 using the existing synthetic set and codebase.*

1. **Re-run Gemini evaluation with 30 Nov fixes (P0)**
   - Run `npm run eval -- --repeats 3` with a valid `GEMINI_API_KEY` (watch free-tier rate limits via `EVAL_DELAY_MS` and test `gemini-3.5-flash` vs `gemini-3.5-flash-lite`).
   - Verify whether S01, S03, and S08 now pass after the `K8S_REASONS` enum and `STRUCTURAL` test changes. Save outputs under `eval/gemini/<model>-run2/`.
2. **Separate Set A vs Set B in `scripts/eval.ts` + add Scale Test (P0 / P1)**
   - Add `--set synthetic | recorded | all` flag to `scripts/eval.ts` so Set A (recorded) and Set B (synthetic) always output separate summary tables and never pool numbers.
   - Add a **Scale test** mode (or `scripts/scale-eval.ts`) comparing tokens, latency, and cost against service count (11-service Online Boutique vs larger recorded OpenTelemetry Demo with Kafka). Save table in `eval/scale.md`.
   - As soon as Person 1 merges Set A fixtures, run `npm run eval -- --set recorded --repeats 3` and `npm run eval -- --set synthetic --repeats 3`, and update `README.md` with exact recorded + synthetic numbers.
3. **Enhance agent tooling (`get_trace` + step budget) (P1)**
   - Add a read-only `get_trace(service)` tool in `src/lib/tools.ts` and expose it in `src/lib/agent.ts` so Gemini can inspect error spans and parent-child call propagation directly (and verify `STEP_BUDGET` 4 vs 6 against the `< 20k` token target).
4. **Automated reliability & safety tests (P0 — PRD R5)**
   - Add a lightweight test script (e.g., `npm test` via `tsx`) covering:
     - 429 / timeout retry + fallback switch (`mode === "fallback"`, confidence ≤ 0.5).
     - Missing-data confidence penalties (`-20%` per missing source) and `inconclusive` test handling.
     - Citation lock rejection on unknown IDs, wrong service, and out-of-window timestamps.
     - All unsafe `kubectl` commands blocked by `checkPolicy()` and `apply` refused without a valid approval token.
5. **Deploy & verify on Vercel (P0)**
   - Configure `GEMINI_API_KEY`, `GEMINI_MODEL`, and `KAVAL_SECRET` on Vercel, deploy `main`, and verify the live URL (replay verdict, 429 toggle, trace-drop toggle, audit log, and `simulated: true` apply banner).

**Person 2 Done When:**
- `eval/gemini/` contains 3-repeat results for Set B (with 30 Nov fix) and Set A (once recorded), plus `eval/scale.md`.
- Automated test suite passes (`npm test` + `npm run build`).
- Live Vercel URL verified end-to-end.

---

### Person 3 — UI Polish, Alert Matching, B3 Baseline & Postmortem Stretch
*Can start Day 1 in parallel. All UI edits must follow STUTHI's rules in `PROGRESS.md`.*

1. **B3 Human Baseline & Bottleneck Substantiation (P0/P1 — PRD R1 & §8)**
   - Author `docs/b3-protocol.md`: standardized think-aloud script, 3 selected incidents, Grafana-only dashboard checklist, timing sheet, and notes citing the Google SRE book (*Emergency Response* chapter) + team survey data (`n` reported honestly).
   - Recruit 3–5 engineers/volunteers, run timed Grafana-only diagnosis sessions, and record per-session times and accuracy in `eval/b3-results.md` to compare against Kaval's `< 60 s` target.
2. **Upgrade Paste-an-Alert to auto-match scenarios / live source (P1)**
   - Update `src/app/api/investigate/route.ts` and `src/components/Workspace.tsx` so pasting raw Alertmanager JSON (with `labels.service` / `alertname`) or plain-text alert descriptions without pre-selecting a scenario automatically matches the best scenario window (or routes to `LiveSource` when live env vars are active).
3. **Provenance & Live Mode UI clarity (P0)**
   - Ensure `Workspace.tsx` clearly distinguishes **Synthetic** vs **Recorded** scenarios (Set B vs Set A) and displays a **Live cluster** badge when `LiveSource` is active, respecting STUTHI's constraints (≤ 65-char lines, `#E8A33D` accent, non-color state indicators, 44px targets, `< 300ms` transform/opacity motion).
   - Update `docs/scenarios.md` with Set A rows (ID, title, known cause, fault type, missing data, inject command) and update `docs/PROGRESS.md` / `PROGRESS.md` as items complete.
4. **Stretch — Cited Postmortem Draft (P2)**
   - Write the 5-line UI direction and get approval from STUTHI first.
   - Generate a Markdown postmortem draft (timeline from verdict claims + `.kaval/audit.jsonl`, root cause, action taken, open uncertainties) with a reviewer-edit counter before export/copy.
5. **Stretch — Slack Approve/Block Card (P2)**
   - Optional webhook endpoint formatting a Slack Block Kit card with verdict summary + Approve/Block action callbacks routed through `checkPolicy` and `approvalToken`.

**Person 3 Done When:**
- `docs/b3-protocol.md` and `eval/b3-results.md` document ≥ 3 timed human baseline sessions.
- Pasting an alert alone in the UI resolves and runs an investigation cleanly; Set A vs Set B provenance badges are clear.
- `docs/scenarios.md` and `PROGRESS.md` reflect the final Round 2 state.

---

## 4. Recommended Execution Timeline

| Window | Person 1 (Infra/Data) | Person 2 (AI/Eval/Deploy) | Person 3 (UX/B3/Docs) |
|---|---|---|---|
| **Days 1–3** *(1–3 Dec)* | Spin up `kind`/Docker stack; add `chaos/` or `scripts/otel/`; verify Prom/Jaeger/Loki scraping | Re-run `npm run eval -- --repeats 3` on Set B; split `eval.ts` for Set A vs B; add safety/fallback tests | Write `docs/b3-protocol.md`; implement standalone paste-an-alert matching in API + UI |
| **Days 4–7** *(4–7 Dec)* | Record ≥ 10 Set A faults; verify `KAVAL_ALLOW_APPLY=true` on `kind`; build `src/lib/sources/live.ts` | Add `get_trace` tool; deploy & verify Vercel; run Set A eval (`--repeats 3`) + Scale test as fixtures land | Run 3–5 B3 human sessions; add Set A/Recorded & Live UI badges; update `docs/scenarios.md` |
| **Days 8–11** *(8–11 Dec)* | Wire `LiveSource` into `/api/investigate` for local demo; record backup demo video | Finalize `eval/` tables & `README.md` numbers; verify `npm run build` & `npm test` on clean clone | Finalize `eval/b3-results.md` & `PROGRESS.md`; start Postmortem stretch (with 5-line UI approval) |
| **12–13 Dec** | **Round 2 Online Meet** (live demo + eval table) | | |
| **14–27 Dec** | GCP Observability adapter (stretch) & rehearsal | Prompt/stability polish & rehearsal | Postmortem edit counter + Slack card (stretch) & rehearsal |
