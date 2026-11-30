# Kaval with Gemini vs rule-based vs baselines

Run 30 Nov 2026 on the 14 synthetic replay scenarios (S01 to S12, D1, D2). Model: **gemini-3.5-flash-lite**.
The rule-based results in `eval/results.*` are untouched; Gemini results live in this folder.

| | Top-1 | Top-3 | Cause type | Time to diagnosis | Tokens / incident | Cost / incident |
|---|---|---|---|---|---|---|
| **Kaval + Gemini**, after fix, 3 runs each (42 runs) | **42/42 (100%)** | 100% | 81% | 4.3 s avg (max 6.8 s) | 6,544 | ~$0.0041 |
| Kaval + Gemini, before fix, 1 run | 11/14 (79%) | 100% | 64% | 4.8 s avg (max 7.5 s) | 6,522 | ~$0.0041 |
| Kaval rule-based (eval/results.md) | 14/14 (100%) | 100% | 93% | well under 1 s | 0 | $0 |
| B1 raw-log prompt (Gemini, no tools) | 14/14 (100%) | 100% | not scored | 0.7 s | 8,899 | ~$0.003 |
| B2 most alerts | 6/14 (43%) | 13/14 (93%) | not scored | instant | 0 | $0 |

Stability: after the fix, every scenario gave the same top service in all 3 runs (14/14).
Citation validity: 0.915 average (rule-based is 1.0). Some Gemini claims cite ledger IDs that don't hold up and are flagged.

## Misses and failures

- **API failures:** none on flash-lite. 2 retries across 42 Kaval runs, 0 fallbacks, 0 B1 errors.
- **Before the fix**, S01, S03 and S08 returned no verdict: Gemini wrote sentences into tool args
  (for example k8s_event reason = "Confirm that image pull failures occurred for the pod."), the test FAILED,
  and the true cause was ruled out. The build thread fixed this (enum reasons, sentence-like args are
  INCONCLUSIVE, stray args dropped, one failed mechanism test no longer rules a service out).
- **Cause-type misses after the fix:** S03 crash called bad_config (3/3 runs; a replicas 1 -> 0 config change is
  in the data, so this is arguable), S12 resource_exhaustion called bad_config (3/3), S04 latency called
  resource_exhaustion (2/3).

## gemini-3.5-flash could not be scored

- `gemini-flash-latest` (the old default) returns HTTP 404 for this key; `gemini-2.5-flash` is closed to new users.
- `gemini-3.5-flash` returned 503 "high demand" and then 429: the free tier allows **20 requests per day** for it.
  One Kaval investigation uses roughly 3 to 6 calls, so a 14-scenario eval (about 80+ calls) cannot run on the free tier,
  and a live demo on 3.5-flash would run out after a handful of investigations.
- Cost is an estimate from published prices: flash-lite $0.30 / $2.50 per 1M in/out tokens.

## Reproduce

```
GEMINI_MODEL=gemini-3.5-flash-lite GEMINI_PRICE_IN_PER_M=0.3 GEMINI_PRICE_OUT_PER_M=2.5 \
EVAL_DELAY_MS=8000 npm run eval -- --repeats 3
```
(eval.ts writes to eval/results.*, so run it in a copy and move the output here.)

Folders: `flash-lite-run1/` (before fix), `flash-lite-x3-after-fix/` (after fix, 3 runs).
