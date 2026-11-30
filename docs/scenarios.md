# Scenario set

Kaval separates **Set A (recorded)** from **Set B (synthetic)** and never mixes their accuracy numbers.

---

## Set A: Recorded OpenTelemetry Demo (`R01`–`R12`, awaiting live capture)

**Provenance:** Real 15-minute telemetry windows injected via `bash scripts/otel/inject.sh <id>` against a local OpenTelemetry Demo (`2.1.3`) Docker Compose stack and captured via `scripts/record-fixture.ts` into `src/fixtures/recorded/`.  
**Status (30 Nov 2026):** Injection scripts and recorder are implemented (`scripts/otel/up.sh`, `scripts/otel/inject.sh`, `scripts/record-fixture.ts`); live recording requires a machine with Docker (`0` recorded fixtures committed yet).

| ID | Fault Type | Target Service / Component | Inject (`scripts/otel/inject.sh`) | Status |
|---|---|---|---|---|
| R01 | bad_config | `cart` | `cartFailure=on` (flagd) | Ready to record |
| R02 | bad_config | `payment` | `paymentFailure=100%` (flagd) | Ready to record |
| R03 | bad_config | `product-catalog` | `productCatalogFailure=on` (flagd) | Ready to record |
| R04 | bad_config | `ad` | `adFailure=on` (flagd) | Ready to record |
| R05 | resource_exhaustion | `email` | `emailMemoryLeak=10x` (flagd) | Ready to record |
| R06 | latency | `image-provider` | `imageSlowLoad=5sec` (flagd) | Ready to record |
| R07 | latency | `kafka` | `kafkaQueueProblems=1000` (flagd) | Ready to record |
| R08 | resource_exhaustion | `ad` | `adHighCpu=on` (flagd) | Ready to record |
| R09 | bad_config | `recommendation` | `recommendationCacheFailure=on` (flagd) | Ready to record |
| R10 | crash | `valkey-cart` | `docker compose stop valkey-cart` | Ready to record |
| R11 | crash | `quote` | `docker compose stop quote` | Ready to record |
| R12 | crash | `currency` | `docker compose stop currency` | Ready to record |

---

## Set B: Synthetic Online Boutique (`S01`–`S12`, `D1`, `D2`)

14 scenarios on Online Boutique: 12 injected faults across 4 fault types, plus 2 decoys where a noisy but healthy service alerts the most. Each has one known cause.

**Provenance.** The replay fixtures `S01`–`S12`, `D1`, `D2` in `src/fixtures/` are **synthetic**. `scripts/gen-fixtures.ts` generates them, seeded, from a model of the Online Boutique call graph and each fault's known effects: when it starts, which signals move, how it cascades to callers, and the log, event and change records it leaves. They are not recordings from a cluster. Run `scripts/inject.sh <id>` on your own kind cluster, then `scripts/record-fixture.ts <id>`, to capture real recordings into `src/fixtures/recorded/`. Every result table says which kind of data it used.

**Known simplification.** Synthetic cascades are cleaner than real ones: callers break in a strict order and baselines are steady. Expect lower accuracy on recorded data, and report it.

| ID | Title | Known cause | Type | Missing data | Decoy | Inject |
|---|---|---|---|---|---|---|
| S01 | Checkout failing, carts empty | cartservice: cartservice crash-looping (process exits on start) | crash | – | – | `kubectl patch deploy cartservice -p '{"spec":{"template":{"spec":{"containers":[{"name":"s` |
| S02 | Prices not loading on product pages | currencyservice: currencyservice crash-looping (unhandled exception on startup) | crash | – | – | `kubectl patch deploy currencyservice ... command=[node,-e,process.exit(1)]` |
| S03 | Home page 500s, catalog empty | productcatalogservice: productcatalogservice scaled to 0 replicas | crash | – | – | `kubectl scale deploy productcatalogservice --replicas=0` |
| S04 | Add to cart slow, checkout timing out | redis-cart: 500 ms network delay injected on redis-cart | latency | – | – | `kubectl apply -f chaos/redis-latency.yaml   # Chaos Mesh NetworkChaos delay 500ms` |
| S05 | Orders take 6+ seconds to place | paymentservice: 500 ms network delay injected on paymentservice | latency | – | – | `kubectl apply -f chaos/payment-latency.yaml` |
| S06 | Shipping quotes slow (no traces) | shippingservice: 500 ms network delay injected on shippingservice | latency | trace | – | `kubectl apply -f chaos/shipping-latency.yaml && kubectl scale deploy otel-collector --repl` |
| S07 | Every order fails at payment step | checkoutservice: checkoutservice PAYMENT_SERVICE_ADDR set to a wrong host | bad_config | – | – | `kubectl set env deploy/checkoutservice PAYMENT_SERVICE_ADDR=paymentservice-v2:50051` |
| S08 | Recommendations missing after deploy | recommendationservice: recommendationservice deployed with a non-existent image tag | bad_deploy | – | – | `kubectl set image deploy/recommendationservice server=gcr.io/google-samples/microservices-` |
| S09 | Ads throwing errors after flag flip | adservice: adservice feature flag AD_CONTEXT_V2=true enables a broken code path | bad_config | – | – | `kubectl set env deploy/adservice AD_CONTEXT_V2=true` |
| S10 | Ads intermittently down, pods restarting | adservice: adservice memory limit too low, OOMKilled repeatedly | resource_exhaustion | – | – | `kubectl set resources deploy/adservice --limits=memory=180Mi` |
| S11 | Whole site sluggish (catalog logs missing) | productcatalogservice: productcatalogservice CPU-throttled at its 100m limit | resource_exhaustion | log (productcatalogservice) | – | `kubectl apply -f chaos/catalog-cpu-stress.yaml   # StressChaos 2 workers` |
| S12 | Cart errors under load | cartservice: cartservice Redis connection pool exhausted (pool size 4) | resource_exhaustion | – | – | `kubectl set env deploy/cartservice REDIS_POOL_SIZE=4 && scale loadgenerator users to 200` |
| D1 | Order emails failing; recommendations noisy | emailservice: emailservice crash-looping | crash | – | recommendationservice | `kubectl patch deploy emailservice ... command=[python,-c,exit(1)]` |
| D2 | Prices slow; ads alerting constantly | currencyservice: 500 ms network delay injected on currencyservice | latency | – | adservice | `kubectl apply -f chaos/currency-latency.yaml` |
