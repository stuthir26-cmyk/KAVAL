# Kaval scale test (tokens & time vs. service count)

Generated 2026-11-30T16:40:17.504Z. Mode: rule-based fallback (`--no-gemini`).

Reproduce:
- With Gemini: `npm run eval:scale`
- Without Gemini (ledger reduction & deterministic latency only): `npm run eval:scale -- --no-gemini`

| Configuration | Provenance | Services | Raw items | Ledger items | % of raw | Prompt tokens | Output tokens | Total tokens | Est. cost | Latency (ms) | Top-1 |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| S04 (Online Boutique) | Set B (synthetic) | 11 | 3583 | 16 | 0.45% | 0 | 0 | 0 | $0 | 10 | ✅ (fallback) |
| Scaled 25 services | Synthetic scale extrapolation (from S04) | 25 | 8066 | 16 | 0.20% | 0 | 0 | 0 | $0 | 2 | ✅ (fallback) |
| Scaled 50 services | Synthetic scale extrapolation (from S04) | 50 | 16071 | 16 | 0.10% | 0 | 0 | 0 | $0 | 3 | ✅ (fallback) |
| Scaled 80 services | Synthetic scale extrapolation (from S04) | 80 | 25677 | 16 | 0.06% | 0 | 0 | 0 | $0 | 3 | ✅ (fallback) |

## Notes
- The evidence ledger caps focus at the top 4 suspects plus their earliest demoting dependency (`buildLedger` in `src/lib/ledger.ts`), so ledger items stay bounded even as cluster service count grows from 11 to 80.
- No recorded Set A fixtures are registered in `src/fixtures/index.ts` yet; re-run `npm run eval:scale` after Set A lands to include recorded OpenTelemetry Demo scaling rows automatically.
