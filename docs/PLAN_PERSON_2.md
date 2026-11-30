# Person 2 Plan: AI Agent, Evaluation, Testing & Deployment

**Role:** AI, Eval & Reliability Lead  
**Parent plan:** [REMAINING_IMPLEMENTATION_PLAN.md](REMAINING_IMPLEMENTATION_PLAN.md)  
**Target:** Round 2 live demo & eval table (12–13 Dec 2026) · Grand Finale (28–29 Dec 2026)

---

## 1. File Ownership (Avoid Merge Conflicts)

You primarily own:
- `scripts/eval.ts` and any new `scripts/scale-eval.ts` / test scripts
- `eval/*` (`eval/gemini/*`, `eval/scale.md`, updated `eval/results.*`)
- `src/lib/tools.ts`, `src/lib/agent.ts`, `src/lib/investigate.ts`
- `README.md` (evaluation numbers & model notes)
- Vercel deployment & environment configuration

Coordinate with **Person 1** for Set A recorded fixtures (`src/fixtures/index.ts`) and **Person 3** for `docs/PROGRESS.md` / `PROGRESS.md` updates.

---

## 2. Local Setup

```bash
npm install
cp .env.example .env.local   # add your own GEMINI_API_KEY from Google AI Studio
npm run dev                  # http://localhost:3000
npm run eval -- --no-gemini  # sanity check rule-based baseline without API calls
```

> **Model note from `PROGRESS.md`:** `gemini-flash-latest` returned 404 and 2.5 Flash is closed to new users. Default is `gemini-3.5-flash` (which hit 503/429 under load in earlier runs) while `gemini-3.5-flash-lite` succeeded. Respect `EVAL_DELAY_MS` (default `6000` ms) to avoid free-tier rate limits.

---

## 3. Tasks & Acceptance Checks

### Task 2.1 (P0, Start Immediately): Re-Run Gemini Eval with 30 Nov Fixes (`--repeats 3`)
- **Why:** On 30 Nov, `tools.ts` and `investigate.ts` were patched to fix the 3 synthetic misses (`S01`, `S03`, `S08`) from `eval/gemini/flash-lite-run1/results.md` (fixed `K8S_REASONS` enum, inconclusive on sentence patterns, drop stray args, only `onset_order`/`metric_anomalous` rule out on 1 miss). Those fixes have **not yet been re-scored with Gemini**.
- **Work:**
  - Run `npm run eval -- --repeats 3` (test `gemini-3.5-flash-lite`, and test `gemini-3.5-flash` if quota/503 allows).
  - Save the full CSV, JSON, and Markdown outputs under `eval/gemini/<model>-run2/` (never overwrite `flash-lite-run1` without keeping history).
  - Verify whether `S01`, `S03`, and `S08` now pass and record run-to-run stability (`same_answer_every_run`).
- **Done when:** `eval/gemini/` holds a complete 3-repeat run on all 14 Set B scenarios with misses (if any) honestly reported.

### Task 2.2 (P0): Separate Set A vs. Set B in `scripts/eval.ts` + Score Set A
- **Why:** `PRD.md` and `docs/IMPLEMENTATION_PLAN.md` forbid mixing synthetic and recorded results in one headline number.
- **Work:**
  - Add a `--set synthetic|recorded|all` flag (or `--out <dir>`) to `scripts/eval.ts` so Set A (recorded) and Set B (synthetic) generate separate tables (`eval/recorded/` and `eval/synthetic/` or `eval/gemini/`), clearly labelled with dataset provenance.
  - Once **Person 1** pushes Set A fixtures, run `npm run eval -- --set recorded --repeats 3` (with Gemini) and `--no-gemini` (rule-based fallback vs. B2) and commit the results.
  - Update `README.md` with exact Set A and Set B numbers side by side (top-1, top-3, cause-type, citation validity, tokens, cost, fallbacks).
- **Done when:** One command reproduces Set A and Set B tables separately, and `README.md` reflects verified post-fix numbers.

### Task 2.3 (P1): Scale Test (Tokens & Time vs. Service Count)
- **Why:** Implements `docs/IMPLEMENTATION_PLAN.md` item 2.3 and `PRD.md` §8 ("report tokens per incident against service count").
- **Work:**
  - Run the investigation pipeline on the 11-service Online Boutique set vs. the larger recorded Set A / OpenTelemetry Demo stack (with more services / Kafka).
  - Output `eval/scale.md` showing service count, raw telemetry items, ledger items sent to Gemini (% reduction), prompt/output tokens, estimated cost, and end-to-end latency.
- **Done when:** `eval/scale.md` is committed with reproducible command instructions.

### Task 2.4 (P1): Add `get_trace` Read-Only Tool & Tune Agent Budget
- **Why:** `docs/IMPLEMENTATION_PLAN.md` architecture includes `get_trace`, whereas `src/lib/tools.ts` and `src/lib/agent.ts` currently expose 5 tools (`onset_order`, `metric_anomalous`, `logs_match`, `recent_change`, `k8s_event`) with `STEP_BUDGET = 4`.
- **Work:**
  - Add read-only `get_trace(service)` in `src/lib/tools.ts` (inspecting error spans and upstream/downstream span timings from `t.spans`, handling missing traces as `inconclusive`).
  - Expose `get_trace` in `src/lib/agent.ts` and evaluate whether `STEP_BUDGET = 6` improves accuracy without exceeding the `< 20k` tokens/incident PRD target.
- **Done when:** `get_trace` runs in the tool-calling loop, creates valid ledger evidence IDs, and passes citation lock checks.

### Task 2.5 (P0): Automated Failure-Switch & Safety Tests (PRD R5)
- **Why:** `PRD.md` R5 requires failure switches and safety gates to be covered in tests.
- **Work:**
  - Add a test script (e.g., `npm test` via `tsx`) asserting:
    1. `simulate: "429"` and `"timeout"` fall back cleanly (`mode === "fallback"`, `confidence <= 0.5`, `fallback_reason` set).
    2. `dropSources: ["trace"]` / `["log"]` apply the `-20%` missing-data penalty and mark dependent tests `inconclusive` rather than ruling out the true cause.
    3. `validateClaim()` rejects unknown ledger IDs, mismatched services, and out-of-window timestamps.
    4. `checkPolicy()` blocks all 7+ unsafe `kubectl` commands and `verifyApproval()` refuses apply without a valid token.
- **Done when:** `npm test` and `npm run build` pass cleanly with zero TypeScript or lint errors.

### Task 2.6 (P0): Deploy & Verify on Vercel
- **Work:**
  - Set `GEMINI_API_KEY`, `GEMINI_MODEL`, and `KAVAL_SECRET` in Vercel environment variables and deploy `main`.
  - Smoke-test the live URL: run an investigation, toggle "simulate 429", toggle "drop traces", verify citation drawer, confirm/correct decision, approve action (confirm `simulated: true` banner), and verify audit log persistence in `/tmp`.
- **Done when:** Live Vercel URL works end-to-end and build succeeds with no live-cluster env vars set.

---

## 4. Handoffs & Timeline

| Window | Deliverable | Coordinates With |
|---|---|---|
| **Days 1–3 (1–3 Dec)** | Re-run `eval -- --repeats 3` on Set B; split `--set` in `scripts/eval.ts`; add `npm test` | **Person 3** (for `PROGRESS.md` numbers) |
| **Days 4–7 (4–7 Dec)** | Deploy & verify Vercel; add `get_trace`; score Set A once **Person 1** lands fixtures + run Scale test | **Person 1** (Set A fixtures) |
| **Days 8–11 (8–11 Dec)** | Finalize `eval/` tables and `README.md`; verify `npm test` + `npm run build` | **Person 1 & 3** (Round 2 deck/demo) |
| **14–27 Dec** | Prompt/stability tuning on any Set A edge cases & rehearsal | Finale |

---

## 5. Non-Negotiable Rules

- **Honesty:** Never tune prompts silently on the test set without documenting it, never fake Gemini calls, and never pool synthetic and recorded accuracy into a single headline metric.
- **Privacy & Security:** All telemetry must go through `redact()` (`src/lib/redact.ts`) before Gemini calls. Never commit `.env.local` or API keys.
