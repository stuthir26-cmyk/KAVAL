# Log volume: raw-log prompting (B1) vs Kaval

Generated 2026-12-26T07:13:52.656Z. 14 scenarios, each with its logs multiplied by 1, 5, 20, 50x using ordinary INFO traffic from every service. Deterministic run: sizes and visibility only, no Gemini answers (add `--gemini` for those).

![Tokens and visibility as log volume grows](volume.svg)

| Logs | Avg log lines | B1 prompt if sent whole (tokens) | B1 actually sent (tokens) | B1 cut to fit | B1 still sees the first error of the broken service | Kaval evidence items | Kaval tokens | Kaval top-1 (rule-based) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 1x | 213 | 5,511 | 5,532 | 0/14 | 7/7 | 13 | 2,507 | 14/14 |
| 5x | 1,063 | 29,992 | 15,021 | 14/14 | 7/7 | 13 | 2,507 | 14/14 |
| 20x | 4,253 | 121,806 | 15,021 | 14/14 | 0/7 | 13 | 2,507 | 14/14 |
| 50x | 10,632 | 305,434 | 15,021 | 14/14 | 0/7 | 13 | 2,507 | 14/14 |

## How to read this
- **B1** pastes alerts and every log line into one prompt. Past `B1_MAX_CHARS` (60,000 characters, to stay inside free-tier request limits) it keeps only the newest lines, so the first errors, which show where the fault started, are the first thing it loses.
- "Still sees the first error" counts scenarios whose broken service logs at least one WARN or ERROR line; latency faults often log none.
- **Kaval** sends Gemini its evidence ledger, not the logs. The ledger is built from the who-broke-first ranking, so its size stays flat as volume grows.
- Token figures here are estimates (characters / 4) of the telemetry each one sends. With Gemini, Kaval's full call including instructions measured about 6.5k tokens at 1x (eval/gemini/).
- Logs are synthetic, so treat these as the shape of the trend, not production numbers.
