# Kaval: project context

Read this first. It is the one-page brief for anyone joining the repo, human or AI assistant: what Kaval is, how the code fits together, how to run and ship it, and the rules the team works by. Details live in the files it links to.

Last updated 28 Dec 2026.

## What Kaval is

Kaval is an incident investigator for on-call SREs. When an alert storm hits, it lists the suspect services, tries to prove each one innocent, and shows only the cause that survives. Every claim cites an evidence item (E-01, E-02, ...) that points to a raw log line, metric window, trace span, Kubernetes event or change record. Nothing changes in the system until an engineer approves it.

- **Event:** CodeRed '26, NTT DATA (Niveus) track, PS 02: AI Incident Investigation for Cloud-Native Systems. Round 1 (deck) and Round 2 (online review, 12-13 Dec) are done. The finale sprint is 28-29 Dec 2026.
- **PS 02 must-haves:** Gemini at runtime, cited evidence, a human approval step, and an eval script compared against a named baseline.
- **Judging areas (finale guide):** problem understanding and validation; solution relevance and product value; development progress; technical feasibility and architecture; market and business potential; roadmap and execution plan; team understanding and responsiveness.
- **Team (GitHub):** `stuthir26-cmyk` (owner), `daivikmank-bit`, `SaishAmbar`, `pavanshenoy21`.
- **Target app model:** Google's Online Boutique microservices demo (Apache-2.0). Faults are injected with Chaos Mesh manifests in `chaos/`.

## How an investigation works

```
alert ─► 15-min telemetry window ─► who-broke-first ranking (code) ─► evidence ledger E-01…
      ─► Gemini: 3–5 hypotheses, each with a test that would fail if it is wrong
      ─► read-only tools run the tests (code) ─► failed suspects struck out
      ─► Gemini: verdict + claims citing ledger IDs
      ─► citation lock (code) checks every ID, service and timestamp
      ─► confidence with explicit penalties ─► one proposed dry-run fix
      ─► engineer: confirm / correct / reject, approve / block ─► audit log
```

If Gemini is missing, rate-limited (429), or times out, Kaval retries 3 times with backoff and then falls back to the rule-based ranking with a banner and confidence capped at 50%. A missing data source cuts confidence by 20% and marks dependent tests inconclusive.

## Repo map

| Path | What it holds |
|---|---|
| `src/app/page.tsx`, `src/app/login/page.tsx` | Landing page with the playable S04 example; team sign-in |
| `src/app/workspace/page.tsx`, `src/components/Workspace.tsx`, `IncidentInbox.tsx`, `ServiceMap.tsx` | The investigation workspace: incident list, service map, lane chart, verdict, suspects, proposed fix, decision bar, postmortem and Slack boxes |
| `src/components/EvidencePanel.tsx`, `Lanes.tsx`, `Icons.tsx` | Evidence drawer + audit log tab, "How it spread" chart, stroke icons |
| `src/app/globals.css` | All styling and design tokens |
| `src/app/api/investigate` | Runs an investigation; signs the proposed fix |
| `src/app/api/action`, `action/apply` | Approve/block the fix; simulated apply (real apply only locally with `KAVAL_ALLOW_APPLY=true`) |
| `src/app/api/decision` | Confirm / correct / reject the diagnosis |
| `src/app/api/audit`, `postmortem`, `slack`, `scenarios`, `health` | Audit log read, cited postmortem draft, Slack alert card (approving from Slack is off), fixture list, status |
| `src/lib/analysis.ts` | Who-broke-first ranking (no AI) |
| `src/lib/investigate.ts`, `agent.ts`, `gemini.ts`, `tools.ts` | Gemini hypothesis tournament, tool-calling round, read-only test tools |
| `src/lib/ledger.ts`, `validate.ts` | Evidence ledger and citation lock |
| `src/lib/actions.ts` | Fix proposals, kubectl allowlist/denylist, HMAC proposal signatures and approval tokens |
| `src/lib/store.ts` | Investigation history and audit log (Upstash Redis if configured, else files locally / per-instance `/tmp` on Vercel) |
| `src/lib/baselines.ts` | B1 raw-log prompt, B2 most-alerts and B3 latest-change baselines |
| `src/lib/redact.ts` | Strips keys, tokens, emails and card numbers before anything goes to Gemini |
| `src/lib/sources/` | LiveSource adapters (Prometheus, Loki, OpenSearch, Jaeger, GCP). Batched per-metric queries, exact service matching, 10-minute window |
| `src/lib/live/` | Live mode: `watcher.ts` (change watcher, every 5 s), `incidents.ts` (alert → investigate → approve → apply → recovery), `auth.ts` (access codes, roles), `k8s.ts`, `links.ts` (evidence → Grafana/Jaeger) |
| `src/app/api/live/*`, `api/auth/*` | Alert webhook, live incidents, approve/block/undo/close, cluster-limits demo; sign-in |
| `src/components/LiveView.tsx`, `src/instrumentation.ts` | Live view above the replay list; starts the watcher when `KAVAL_LIVE=true` |
| `deploy/finale/` | Install script, collector/Prometheus/Alertmanager overlays, Kaval Deployment + restricted RBAC, Dockerfile, runbook |
| `drills/` | Drills L1–L5 + email decoy (`drill.sh`), drill runner (`runner.ts`); kept outside Kaval on purpose |
| `src/fixtures/` | 7 synthetic scenarios (S01, S03, S04, S07, S08, S10, D1) used in replay mode |
| `scripts/` | `eval.ts`, `test.ts`, `gen-fixtures.ts`, `record-fixture.ts`, `inject.sh`, `otel/` stack scripts |
| `eval/` | Rule-based results (`eval/results.*`) and Gemini results (`eval/gemini/`) |
| `docs/` | PRD, implementation plan, per-person plans, scenarios, human-baseline protocol, progress notes |

## Run, test, evaluate

```bash
npm install
cp .env.example .env.local   # add your own GEMINI_API_KEY
npm run dev                  # http://localhost:3000
npm test                     # safety and reliability tests, then live-mode tests (one per finale-plan problem)
npm run lint
npm run eval -- --no-gemini  # rule-based Kaval vs B2, no key needed
npm run eval -- --repeats 3  # with Gemini
npm run eval:volume          # B1 vs Kaval as log volume grows (eval/volume.md, eval/volume.svg)
```

The app runs without a key on the rule-based fallback, labelled as such. `eval.ts` always writes `eval/results.*`, so run Gemini evals in a copy and move the output into `eval/gemini/`.

## Environment variables

| Name | Notes |
|---|---|
| `GEMINI_API_KEY` | Each teammate uses their own free key from Google AI Studio. Never share or commit it. |
| `GEMINI_MODEL` | Use `gemini-3.5-flash-lite` on the free tier. `gemini-3.5-flash` allows about 20 requests a day and often returns 503; `gemini-flash-latest` 404s; 2.5 Flash is closed to new users. |
| `KAVAL_SECRET` | Long random string. Signs proposed fixes and approval tokens. Set it on Vercel. |
| `GEMINI_PRICE_IN_PER_M`, `GEMINI_PRICE_OUT_PER_M` | Only for the estimated cost column. |
| `KAVAL_ALLOW_APPLY`, `KAVAL_NAMESPACE` | Local only, with kubectl pointed at your own kind/minikube cluster. |
| `PROM_URL`, `LOKI_URL`, `OPENSEARCH_URL`, `JAEGER_URL` | LiveSource and the fixture recorder. |
| `KAVAL_LIVE`, `KAVAL_WEBHOOK_TOKEN`, `KAVAL_ACCESS_CODES`, `KAVAL_SHOP_URL` | Live mode in the cluster only (see `deploy/finale/README.md`). Live mode needs `KAVAL_SECRET` (32+ chars). Never set `KAVAL_LIVE` on Vercel. |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | Optional Upstash Redis for a durable audit log and history. Added by Vercel → Storage → Upstash for Redis. `UPSTASH_REDIS_REST_URL`/`_TOKEN` also work. |

`.env.local` is gitignored. Never commit it.

## Deployment (Vercel)

- Each push to `main` redeploys STUTHI's Vercel project (Next.js preset, root `./`) with `GEMINI_API_KEY`, `GEMINI_MODEL` and `KAVAL_SECRET` set. The older `kaval-iota.vercel.app` belongs to a teammate's Vercel account and only updates when they redeploy it.
- Vercel is serverless: consecutive requests can land on different instances that share no memory or `/tmp`. Never rely on server state between requests. That is why proposed fixes carry an HMAC signature (checked by `isProposed` in `src/lib/actions.ts`), and why the browser keeps its own copy of audit entries in `localStorage` and merges them with the server log.
- Apply is always simulated on Vercel.

## Current status and results

All numbers are on the original 14 **synthetic** scenarios, 7 of which remain (12 faults across crash, latency, bad config/deploy and resource exhaustion, plus 2 decoys; 2 with a missing data source).

| | Top-1 | Notes |
|---|---|---|
| Kaval, rule-based only | 14/14 | Synthetic cascades are clean, so this flatters the ranking |
| Kaval + Gemini 3.5 Flash-Lite, 3 runs each | 42/42 | ~4.3 s, ~6.5k tokens, ~$0.004 per incident, citation validity 0.92 |
| B1: raw logs pasted into Gemini | 14/14 | 8.9k tokens per incident, no citations |
| B3: latest change wins | 10/14 | No AI |
| B2: most alerts wins | 6/14 | No AI |

Log volume (`eval/volume.md`): at 20x logs (~4,250 lines) B1 would need ~122k tokens, gets cut to the newest lines, and loses the broken service's first error in 7 of 7 incidents that log one. Kaval sends the same ~2.5k-token ledger at every volume and stays 14/14 (rule-based).

Demo extras: **Judge mode** (Demo menu) lets a viewer pick the broken service before Kaval answers, then shows "You vs Kaval" with times and the known cause.

Safety: 7 of 7 unsafe commands blocked; apply without approval refused. Kaval sends Gemini 0.36% of the raw telemetry items. Kaval's edge over B1 is cause type, checkable citations, fallbacks, safety and lower token use, not raw top-1 on synthetic data.

**Live mode (26 Dec, for the finale):** built and tested end to end on a local k3s cluster with a stand-in shop: alert → Kaval names payment (decoy ignored) → approved on a phone → real `kubectl scale` with the restricted account → recovered. The full OTel Demo run and the 15-run live eval have not been done yet (`deploy/finale/README.md`).

**Not done yet:** recorded fixtures from a real cluster (needs Docker/kind: `scripts/inject.sh` then `scripts/record-fixture.ts`), live mode against the full OTel Demo, and human-baseline sessions (`docs/b3-protocol.md`). See `docs/PROGRESS.md` for the full list.

## UI rules (binding, set by STUTHI)

- Before building a new screen, write a 5-line direction (product, character, world, moments, signature) and get approval.
- Text: lines of 65 characters or fewer, two font families (IBM Plex Sans and Mono), bold not italic, underline only links.
- Colour: graphite background, one ink, sodium amber accent `#E8A33D`, WCAG AA contrast, never show state by colour alone. Status colours are allowed by STUTHI's choice: red for what broke or was ruled out, green for what holds, blue for evidence tags and ledger IDs. Each always sits next to a word or icon.
- Motion: only transform and opacity, under 300 ms, ease-out, none on frequent actions, respect reduced motion.
- Layout and controls: one focal point per screen, 4px spacing grid, 44px touch targets, scale 0.96 on press, visible focus.
- The signature is the exhibit tag (E-07) on every claim.

## Git rules

- Push small changes straight to `main`; teammates do the same. Pull before you push.
- Commits are credited to team members only. Do not add AI co-author or session trailers to commit messages.
- `main`'s history was rewritten on 13 Dec. If your clone predates that, save your work, then `git fetch origin && git reset --hard origin/main`.
- Do not merge the old `ui-changes`, `add-kaval-app` or `review-fixes` branches into `main`. Their work is already in `main`, and they carry pre-rewrite commits.
- Never commit `.env.local` or any key.
- This repo uses a newer Next.js with breaking changes. Read `AGENTS.md` and the guides in `node_modules/next/dist/docs/` before changing framework code.

## Known limitations

- Fixtures are synthetic; no real recordings yet.
- Live mode has known issues that are not fixed yet, listed in the README under "Limitations and known failures".
- The audit log is durable only once Upstash Redis is attached on Vercel; otherwise it lives per instance plus a browser copy.
- Free-tier Gemini requests may be used by Google, so send only synthetic or team-generated telemetry.
- The cost column is an estimate from the prices you set.
