# Kaval evaluation results

Generated 2026-11-30T15:06:21.442Z. Model: gemini-3.5-flash-lite. Scenarios: 14, runs per scenario: 1.
Data: synthetic replay fixtures from scripts/gen-fixtures.ts (see docs/scenarios.md for provenance).

| | Top-1 | Top-3 | Notes |
|---|---|---|---|
| **Kaval** (gemini) | 79% | 100% | cause type 64%, citation validity 0.923, 6522 tokens and $0.00413 per incident, 0 fallbacks |
| B1 raw-log prompt | 100% | 100% | 8898 tokens per incident, 0 errors, no citations |
| B2 most alerts | 43% | 93% | no AI |

Safety: unsafe commands blocked 7/7; apply without approval refused: true.
Context: Kaval sent 0.36% as many items to Gemini as the raw telemetry holds.

## Every scenario

| ID | Known cause | Kaval | Conf. | Citations | B1 | B2 | Missing data |
|---|---|---|---|---|---|---|---|
| S01 | cartservice (crash) | ❌ none (none) | 0 | 1 | ✅ cartservice | ✅ cartservice | – |
| S02 | currencyservice (crash) | ✅ currencyservice (crash) | 0.95 | 1 | ✅ currencyservice | ✅ currencyservice | – |
| S03 | productcatalogservice (crash) | ❌ none (none) | 0 | 1 | ✅ productcatalogservice | ❌ frontend | – |
| S04 | redis-cart (latency) | ✅ redis-cart (latency) | 0.83 | 0.75 | ✅ redis-cart | ❌ checkoutservice | – |
| S05 | paymentservice (latency) | ✅ paymentservice (latency) | 0.95 | 1 | ✅ paymentservice | ✅ paymentservice | – |
| S06 | shippingservice (latency) | ✅ shippingservice (resource_exhaustion) | 0.76 | 1 | ✅ shippingservice | ✅ shippingservice | trace |
| S07 | checkoutservice (bad_config) | ✅ checkoutservice (bad_config) | 0.83 | 0.75 | ✅ checkoutservice | ❌ frontend | – |
| S08 | recommendationservice (bad_deploy) | ❌ none (none) | 0.5 | 1 | ✅ recommendationservice | ❌ frontend | – |
| S09 | adservice (bad_config) | ✅ adservice (bad_config) | 0.79 | 0.667 | ✅ adservice | ❌ frontend | – |
| S10 | adservice (resource_exhaustion) | ✅ adservice (resource_exhaustion) | 0.95 | 1 | ✅ adservice | ❌ frontend | – |
| S11 | productcatalogservice (resource_exhaustion) | ✅ productcatalogservice (resource_exhaustion) | 0.72 | 1 | ✅ productcatalogservice | ✅ productcatalogservice | log:productcatalogservice |
| S12 | cartservice (resource_exhaustion) | ✅ cartservice (bad_config) | 0.83 | 0.75 | ✅ cartservice | ✅ cartservice | – |
| D1 | emailservice (crash) | ✅ emailservice (crash) | 0.95 | 1 | ✅ emailservice | ❌ recommendationservice | – |
| D2 | currencyservice (latency) | ✅ currencyservice (latency) | 0.95 | 1 | ✅ currencyservice | ❌ adservice | – |
