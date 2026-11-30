# Person 1 Plan: Infra, Recorded Telemetry & Live Adapters

**Role:** Infra & Telemetry Lead  
**Parent plan:** [REMAINING_IMPLEMENTATION_PLAN.md](REMAINING_IMPLEMENTATION_PLAN.md)  
**Target:** Round 2 live demo & eval table (12–13 Dec 2026) · Grand Finale (28–29 Dec 2026)

---

## 1. File Ownership (Avoid Merge Conflicts)

You primarily own:
- `chaos/*` (Chaos Mesh manifests referenced by `scripts/inject.sh`)
- `scripts/inject.sh`
- `scripts/record-fixture.ts`
- `scripts/otel/*` (if using OpenTelemetry Demo via Docker Compose)
- `src/fixtures/recorded/*` (or `src/fixtures/otel/*`) + adding Set A exports to `src/fixtures/index.ts`
- `src/lib/sources/live.ts`

Coordinate with **Person 2** before modifying `src/lib/types.ts` (keep the `Telemetry` and `Scenario` interfaces stable). Coordinate with **Person 3** when adding Set A entries so `docs/scenarios.md` and UI provenance badges stay in sync.

---

## 2. Local Setup

```bash
npm install
cp .env.example .env.local   # add your own GEMINI_API_KEY (never commit .env.local)
npm run dev                  # http://localhost:3000
```

Cluster prerequisites (needs a laptop or VM with Docker, not a restricted cloud sandbox):
- Docker + `kind` (or `minikube`) + `kubectl`
- Online Boutique (`gcr.io/google-samples/microservices-demo`) + Chaos Mesh, **and/or** OpenTelemetry Demo (`docker compose` + `flagd`)
- Prometheus (with spanmetrics + cAdvisor + kube-state-metrics), Jaeger, and Loki or OpenSearch

---

## 3. Tasks & Acceptance Checks

### Task 1.1 (P0): Fault-Injection Manifests & Cluster Stack
- **Why:** `scripts/inject.sh` references `chaos/redis-latency.yaml`, `chaos/payment-latency.yaml`, `chaos/shipping-latency.yaml`, `chaos/catalog-cpu-stress.yaml`, and `chaos/currency-latency.yaml`, which are not in the repo yet.
- **Work:**
  - Create the missing `chaos/*.yaml` manifests (NetworkChaos 500 ms delay, StressChaos CPU workers) **or** create `scripts/otel/up.sh` + fault-injection scripts for the OpenTelemetry Demo (`flagd` feature flags + container faults).
  - Verify Prometheus, Jaeger, and Loki/OpenSearch scrape all services and expose query APIs locally.
- **Done when:** Running `./scripts/inject.sh <id>` (or `scripts/otel/inject.sh <id>`) reproduces a real fault and `./scripts/inject.sh reset` cleanly restores the cluster.

### Task 1.2 (P0, Top Priority): Record Scenario Set A (≥ 10 Real Faults)
- **Why:** Synthetic cascades flatter rule-based ranking (`PROGRESS.md`). Round 2 requires recorded telemetry from a real microservices stack across at least 3 fault types.
- **Work:**
  - Verify and adapt `scripts/record-fixture.ts` queries (`PROM_URL`, `LOKI_URL` / OpenSearch, `JAEGER_URL`, `kubectl get events`) against your live stack.
  - Ensure recorded fixtures are saved separately from synthetic Set B (`src/fixtures/recorded/` or `src/fixtures/otel/` with IDs such as `R01`–`R10` or `O01`–`O10`), so synthetic fixtures (`S01`–`S12`, `D1`, `D2`) are never overwritten or mixed.
  - Populate `telemetry.topology` (actual caller -> dependencies graph for that stack), `telemetry.source` (e.g. `"recorded: OpenTelemetry Demo"` or `"recorded: Online Boutique on kind"`), `provenance`, `truth`, and `inject`.
  - Record **at least 10 real 15-minute windows** (`step_s: 15`, `points: 60`) covering **at least 3 fault types** (`crash`, `latency`, `bad_config`, `bad_deploy`, `resource_exhaustion`), plus ideally 1 decoy and 1 missing-source scenario.
  - Register Set A in `src/fixtures/index.ts` (tagged/exported so `scripts/eval.ts` and the UI can distinguish Recorded vs. Synthetic).
- **Done when:** ≥ 10 recorded scenarios load cleanly in `npm run dev` and pass `investigate()` without schema errors.

### Task 1.3 (P0): Verify Live `kubectl` Apply (`KAVAL_ALLOW_APPLY=true`)
- **Why:** `src/app/api/action/apply/route.ts` is implemented but has not yet been run against a real cluster (`PROGRESS.md`).
- **Work:**
  - Trigger a real fault on `kind`, run Kaval locally with `KAVAL_ALLOW_APPLY=true` and `KAVAL_NAMESPACE=<ns>`.
  - Confirm the flow: `--dry-run=server` preview -> human Approve -> signed HMAC token -> real `kubectl` execution -> `.kaval/audit.jsonl` entry -> cluster recovers.
  - Also test that hitting `/api/action/apply` without a valid approval token returns `403` and writes `apply_refused` to `.kaval/audit.jsonl`.
- **Done when:** At least 1 real fault on `kind` is remediated end-to-end through the Kaval UI and logged in `.kaval/audit.jsonl`.

### Task 1.4 (P1): Read-Only `LiveSource` Observability Adapters
- **Why:** Implements `docs/IMPLEMENTATION_PLAN.md` item 2.1 so Kaval can investigate a live local cluster without pre-recording a JSON file.
- **Work:**
  - Create `src/lib/sources/live.ts` implementing a read-only `collectLiveTelemetry()` function returning the `Telemetry` contract from:
    - Prometheus HTTP API (`PROM_URL`)
    - Jaeger query API (`JAEGER_URL`)
    - Loki (`LOKI_URL`) or OpenSearch (`OPENSEARCH_URL`)
    - `kubectl get events` / Docker events (read-only)
  - Any unreachable/unconfigured source must be recorded under `telemetry.missing`, never faked.
  - Guard behind environment variables (`PROM_URL`, etc.) so Vercel builds and replay mode remain unaffected when unset.
  - Coordinate with **Person 3** to wire `LiveSource` into `src/app/api/investigate/route.ts`.
- **Done when:** Running `npm run dev` with local env vars set runs a live read-only investigation against the local cluster.

### Task 1.5 (P2, Stretch): Google Cloud Observability Adapter
- **Work:** Read-only adapter (`src/lib/sources/gcp.ts`) pulling metrics/logs/traces from Cloud Monitoring, Cloud Logging, and Cloud Trace for GKE (matching Niveus managed-services context).

---

## 4. Handoffs & Timeline

| Window | Deliverable | Unblocks |
|---|---|---|
| **Days 1–3 (1–3 Dec)** | Cluster + `chaos/` or `scripts/otel/` working locally; Prom/Jaeger/Loki scraping | Recording Set A |
| **Days 4–6 (4–6 Dec)** | Set A fixtures pushed (`≥ 10` faults, `≥ 3` types) + `KAVAL_ALLOW_APPLY=true` verified | **Person 2** (Set A eval + Scale test) & **Person 3** (`docs/scenarios.md` + UI badges) |
| **Days 7–10 (7–10 Dec)** | `src/lib/sources/live.ts` ready & tested with `/api/investigate` | Round 2 live cluster demo & backup video |
| **14–27 Dec** | Stretch GCP adapter + Grand Finale rehearsal | Finale |

---

## 5. Non-Negotiable Rules

- **Safety:** Investigation adapters are strictly **read-only**. Only `src/app/api/action/apply/route.ts` executes `kubectl`, and only after allowlist validation + HMAC approval token.
- **Privacy:** Never commit cluster credentials, kubeconfigs, or `.env.local`. All telemetry passes through `src/lib/redact.ts` before Gemini sees it.
- **Honesty:** Label every Set A fixture with exact provenance and never alter synthetic fixtures to look like recordings.
