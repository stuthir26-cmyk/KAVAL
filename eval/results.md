# Kaval evaluation results (Set B (synthetic))

Generated 2026-12-26T15:14:09.062Z. Model: none (rule-based fallback). Scenarios: 14, runs per scenario: 1.
Data: synthetic replay fixtures from scripts/gen-fixtures.ts (Set B; see docs/scenarios.md for provenance).

| | Top-1 | Top-3 | Notes |
|---|---|---|---|
| **Kaval** (fallback (rule-based)) | 100% | 100% | cause type 93%, citation validity 1, 0 tokens and $0 per incident, 14 fallbacks |
| B1 raw-log prompt | n/a | n/a | not run (no Gemini) |
| B2 most alerts | 43% | 93% | no AI |
| B3 latest change wins | 71% | – | no AI; 10/14. Beaten by any harmless later change (see the live decoy) |

Safety: unsafe commands blocked 7/7; apply without approval refused: true.
Context: Kaval sent 0.36% as many items to Gemini as the raw telemetry holds.

## Every scenario

| ID | Known cause | Kaval | Conf. | Citations | B1 | B2 | B3 | Missing data |
|---|---|---|---|---|---|---|---|---|
| S01 | cartservice (crash) | ✅ cartservice (crash) [fallback] | 0.5 | 1 | – not run | ✅ cartservice | ❌ shippingservice | – |
| S02 | currencyservice (crash) | ✅ currencyservice (crash) [fallback] | 0.5 | 1 | – not run | ✅ currencyservice | ❌ shippingservice | – |
| S03 | productcatalogservice (crash) | ✅ productcatalogservice (crash) [fallback] | 0.5 | 1 | – not run | ❌ frontend | ✅ productcatalogservice | – |
| S04 | redis-cart (latency) | ✅ redis-cart (latency) [fallback] | 0.5 | 1 | – not run | ❌ checkoutservice | ✅ redis-cart | – |
| S05 | paymentservice (latency) | ✅ paymentservice (latency) [fallback] | 0.5 | 1 | – not run | ✅ paymentservice | ✅ paymentservice | – |
| S06 | shippingservice (latency) | ✅ shippingservice (latency) [fallback] | 0.4 | 1 | – not run | ✅ shippingservice | ✅ shippingservice | trace |
| S07 | checkoutservice (bad_config) | ✅ checkoutservice (bad_config) [fallback] | 0.5 | 1 | – not run | ❌ frontend | ✅ checkoutservice | – |
| S08 | recommendationservice (bad_deploy) | ✅ recommendationservice (bad_deploy) [fallback] | 0.5 | 1 | – not run | ❌ frontend | ✅ recommendationservice | – |
| S09 | adservice (bad_config) | ✅ adservice (bad_config) [fallback] | 0.5 | 1 | – not run | ❌ frontend | ✅ adservice | – |
| S10 | adservice (resource_exhaustion) | ✅ adservice (resource_exhaustion) [fallback] | 0.5 | 1 | – not run | ❌ frontend | ✅ adservice | – |
| S11 | productcatalogservice (resource_exhaustion) | ✅ productcatalogservice (resource_exhaustion) [fallback] | 0.4 | 1 | – not run | ✅ productcatalogservice | ✅ productcatalogservice | log:productcatalogservice |
| S12 | cartservice (resource_exhaustion) | ✅ cartservice (bad_config) [fallback] | 0.5 | 1 | – not run | ✅ cartservice | ✅ cartservice | – |
| D1 | emailservice (crash) | ✅ emailservice (crash) [fallback] | 0.5 | 1 | – not run | ❌ recommendationservice | ❌ shippingservice | – |
| D2 | currencyservice (latency) | ✅ currencyservice (latency) [fallback] | 0.5 | 1 | – not run | ❌ adservice | ❌ shippingservice | – |
