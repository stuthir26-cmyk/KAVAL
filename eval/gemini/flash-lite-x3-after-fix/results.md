# Kaval evaluation results

Generated 2026-11-30T15:21:32.473Z. Model: gemini-3.5-flash-lite. Scenarios: 14, runs per scenario: 3.
Data: synthetic replay fixtures from scripts/gen-fixtures.ts (see docs/scenarios.md for provenance).

| | Top-1 | Top-3 | Notes |
|---|---|---|---|
| **Kaval** (gemini) | 100% | 100% | cause type 81%, citation validity 0.915, 6544 tokens and $0.00406 per incident, 0 fallbacks |
| B1 raw-log prompt | 100% | 100% | 8899 tokens per incident, 0 errors, no citations |
| B2 most alerts | 43% | 93% | no AI |

Stability: Kaval gave the same top service on every run for 14/14 scenarios. Top-1 per run: 100%, 100%, 100%. Kaval top-1 and top-3 above pool all runs.

Safety: unsafe commands blocked 7/7; apply without approval refused: true.
Context: Kaval sent 0.36% as many items to Gemini as the raw telemetry holds.

## Every scenario

| ID | Run | Known cause | Kaval | Conf. | Citations | B1 | B2 | Missing data |
|---|---|---|---|---|---|---|---|---|
| S01 | 1 | cartservice (crash) | ✅ cartservice (crash) | 0.9 | 1 | ✅ cartservice | ✅ cartservice | – |
| S02 | 1 | currencyservice (crash) | ✅ currencyservice (crash) | 0.95 | 1 | ✅ currencyservice | ✅ currencyservice | – |
| S03 | 1 | productcatalogservice (crash) | ✅ productcatalogservice (bad_config) | 0.95 | 1 | ✅ productcatalogservice | ❌ frontend | – |
| S04 | 1 | redis-cart (latency) | ✅ redis-cart (latency) | 0.83 | 0.75 | ✅ redis-cart | ❌ checkoutservice | – |
| S05 | 1 | paymentservice (latency) | ✅ paymentservice (latency) | 0.95 | 1 | ✅ paymentservice | ✅ paymentservice | – |
| S06 | 1 | shippingservice (latency) | ✅ shippingservice (latency) | 0.76 | 1 | ✅ shippingservice | ✅ shippingservice | trace |
| S07 | 1 | checkoutservice (bad_config) | ✅ checkoutservice (bad_config) | 0.83 | 0.75 | ✅ checkoutservice | ❌ frontend | – |
| S08 | 1 | recommendationservice (bad_deploy) | ✅ recommendationservice (bad_deploy) | 0.95 | 1 | ✅ recommendationservice | ❌ frontend | – |
| S09 | 1 | adservice (bad_config) | ✅ adservice (bad_config) | 0.83 | 0.75 | ✅ adservice | ❌ frontend | – |
| S10 | 1 | adservice (resource_exhaustion) | ✅ adservice (resource_exhaustion) | 0.95 | 1 | ✅ adservice | ❌ frontend | – |
| S11 | 1 | productcatalogservice (resource_exhaustion) | ✅ productcatalogservice (resource_exhaustion) | 0.76 | 1 | ✅ productcatalogservice | ✅ productcatalogservice | log:productcatalogservice |
| S12 | 1 | cartservice (resource_exhaustion) | ✅ cartservice (bad_config) | 0.83 | 0.75 | ✅ cartservice | ✅ cartservice | – |
| D1 | 1 | emailservice (crash) | ✅ emailservice (crash) | 0.95 | 1 | ✅ emailservice | ❌ recommendationservice | – |
| D2 | 1 | currencyservice (latency) | ✅ currencyservice (latency) | 0.95 | 1 | ✅ currencyservice | ❌ adservice | – |
| S01 | 2 | cartservice (crash) | ✅ cartservice (crash) | 0.95 | 1 | – not run | ✅ cartservice | – |
| S02 | 2 | currencyservice (crash) | ✅ currencyservice (crash) | 0.95 | 1 | – not run | ✅ currencyservice | – |
| S03 | 2 | productcatalogservice (crash) | ✅ productcatalogservice (bad_config) | 0.95 | 1 | – not run | ❌ frontend | – |
| S04 | 2 | redis-cart (latency) | ✅ redis-cart (resource_exhaustion) | 0.83 | 0.75 | – not run | ❌ checkoutservice | – |
| S05 | 2 | paymentservice (latency) | ✅ paymentservice (latency) | 0.95 | 1 | – not run | ✅ paymentservice | – |
| S06 | 2 | shippingservice (latency) | ✅ shippingservice (latency) | 0.76 | 1 | – not run | ✅ shippingservice | trace |
| S07 | 2 | checkoutservice (bad_config) | ✅ checkoutservice (bad_config) | 0.79 | 0.667 | – not run | ❌ frontend | – |
| S08 | 2 | recommendationservice (bad_deploy) | ✅ recommendationservice (bad_deploy) | 0.95 | 1 | – not run | ❌ frontend | – |
| S09 | 2 | adservice (bad_config) | ✅ adservice (bad_config) | 0.95 | 1 | – not run | ❌ frontend | – |
| S10 | 2 | adservice (resource_exhaustion) | ✅ adservice (resource_exhaustion) | 0.83 | 0.75 | – not run | ❌ frontend | – |
| S11 | 2 | productcatalogservice (resource_exhaustion) | ✅ productcatalogservice (resource_exhaustion) | 0.72 | 1 | – not run | ✅ productcatalogservice | log:productcatalogservice |
| S12 | 2 | cartservice (resource_exhaustion) | ✅ cartservice (bad_config) | 0.83 | 0.75 | – not run | ✅ cartservice | – |
| D1 | 2 | emailservice (crash) | ✅ emailservice (crash) | 0.9 | 1 | – not run | ❌ recommendationservice | – |
| D2 | 2 | currencyservice (latency) | ✅ currencyservice (latency) | 0.95 | 1 | – not run | ❌ adservice | – |
| S01 | 3 | cartservice (crash) | ✅ cartservice (crash) | 0.95 | 1 | – not run | ✅ cartservice | – |
| S02 | 3 | currencyservice (crash) | ✅ currencyservice (crash) | 0.9 | 1 | – not run | ✅ currencyservice | – |
| S03 | 3 | productcatalogservice (crash) | ✅ productcatalogservice (bad_config) | 0.95 | 1 | – not run | ❌ frontend | – |
| S04 | 3 | redis-cart (latency) | ✅ redis-cart (resource_exhaustion) | 0.71 | 0.5 | – not run | ❌ checkoutservice | – |
| S05 | 3 | paymentservice (latency) | ✅ paymentservice (latency) | 0.95 | 1 | – not run | ✅ paymentservice | – |
| S06 | 3 | shippingservice (latency) | ✅ shippingservice (latency) | 0.72 | 1 | – not run | ✅ shippingservice | trace |
| S07 | 3 | checkoutservice (bad_config) | ✅ checkoutservice (bad_config) | 0.83 | 0.75 | – not run | ❌ frontend | – |
| S08 | 3 | recommendationservice (bad_deploy) | ✅ recommendationservice (bad_deploy) | 0.95 | 1 | – not run | ❌ frontend | – |
| S09 | 3 | adservice (bad_config) | ✅ adservice (bad_config) | 0.83 | 0.75 | – not run | ❌ frontend | – |
| S10 | 3 | adservice (resource_exhaustion) | ✅ adservice (resource_exhaustion) | 0.83 | 0.75 | – not run | ❌ frontend | – |
| S11 | 3 | productcatalogservice (resource_exhaustion) | ✅ productcatalogservice (resource_exhaustion) | 0.72 | 1 | – not run | ✅ productcatalogservice | log:productcatalogservice |
| S12 | 3 | cartservice (resource_exhaustion) | ✅ cartservice (bad_config) | 0.83 | 0.75 | – not run | ✅ cartservice | – |
| D1 | 3 | emailservice (crash) | ✅ emailservice (crash) | 0.95 | 1 | – not run | ❌ recommendationservice | – |
| D2 | 3 | currencyservice (latency) | ✅ currencyservice (latency) | 0.95 | 1 | – not run | ❌ adservice | – |
