# Human Baseline Protocol (Grafana-Only Think-Aloud)

> "B3" here means the human baseline. In the eval tables, B3 is the "latest change wins" rule.

**Purpose:** Measure how long an engineer takes to diagnose a microservices cascade using standard observability dashboards (Grafana: Prometheus + Loki + Jaeger) without Kaval, and test the assumed 15–45 minute triage bottleneck stated in [PRD.md](PRD.md).

---

## 1. Bottleneck Substantiation

- **Literature baseline:** In Google's *Site Reliability Engineering* (Beyer et al., O'Reilly, Ch. 14 *Managing Incidents* / *Emergency Response*), the primary time sink during early incident response is assembling a shared picture across separate dashboards, logs, and recent changes while noisy downstream symptoms mask the upstream trigger.
- **Team survey (to be reported with true `n`):** Before running B3 sessions, record respondents' typical weekly on-call tools and self-reported time to isolate the broken service during a multi-service cascade. Never extrapolate beyond the true `n`.

---

## 2. Session Rules (3 to 5 Participants)

1. **Setup:** Participant has read-only access to Grafana (service metrics, Loki/OpenSearch logs, Jaeger traces) and Kubernetes/Docker events, plus the service call graph. **Kaval is hidden.**
2. **Briefing (2 min):** Explain that we are measuring the *tool*, not the person. Ask them to think aloud as they switch panels, form hypotheses, and rule services out.
3. **Timer:** Starts when the first firing alert(s) are shown. Stops when the participant names **both** the root-cause service and the mechanism (e.g., `redis-cart` latency vs. `checkoutservice` timeout), or at a 20-minute cap.
4. **No hints:** Facilitator only answers factual questions about dashboard navigation, never about which service broke first.
5. **Same 3 scenarios across all participants:**
   - **Case 1 (Crash cascade):** `S01` (`cartservice` crash-looping; `checkoutservice` and `frontend` alert) or `R10` (`valkey-cart` stopped).
   - **Case 2 (Latency propagation):** `S04` (`redis-cart` 500 ms delay; callers time out) or `R06` (`image-provider` slow load).
   - **Case 3 (Decoy / bad config):** `D1` (`emailservice` crash while `recommendationservice` alerts loudest) or `S07` (`checkoutservice` bad `PAYMENT_SERVICE_ADDR`).

---

## 3. Timing & Observation Sheet

| Field | Value |
|---|---|
| Participant ID | `P1` / `P2` / `P3` / `P4` / `P5` |
| Experience / Role | e.g. 2 yrs SRE / Backend dev |
| Scenario ID | |
| Start time (UTC) | |
| Time to first suspect (s) | |
| Time to final answer (s) | |
| Named service | |
| Named mechanism / cause type | |
| Top-1 correct? (Y/N) | |
| Dashboards visited & switches count | |
| False leads chased (e.g. blamed caller/decoy) | |
| Direct quotes / friction notes | |

---

## 4. Comparison Against Kaval

Log every completed session (including misses and timeouts) in [../eval/b3-results.md](../eval/b3-results.md) and compare:
- **Median & range of time to verdict:** B3 human (seconds) vs. Kaval (`< 60 s` PRD target, measured in `eval/results.md`).
- **Top-1 accuracy:** B3 human vs. Kaval vs. B1 (raw logs) vs. B2 (most alerts).
- **Review load:** Number of panels/alerts inspected manually vs. Kaval's 1 explained incident.
