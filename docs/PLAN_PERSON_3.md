# Person 3 Plan: UI Polish, Alert Matching, B3 Baseline & Postmortem Stretch

**Role:** Product, UX & Human Baseline Lead *(follows STUTHI's UI rules)*  
**Parent plan:** [REMAINING_IMPLEMENTATION_PLAN.md](REMAINING_IMPLEMENTATION_PLAN.md)  
**Target:** Round 2 live demo & eval table (12–13 Dec 2026) · Grand Finale (28–29 Dec 2026)

---

## 1. File Ownership (Avoid Merge Conflicts)

You primarily own:
- `src/components/Workspace.tsx` (and any new UI components under `src/components/`, after 5-line direction approval)
- `src/app/api/investigate/route.ts` (paste-an-alert matching + `LiveSource` routing)
- `docs/b3-protocol.md` and `eval/b3-results.md`
- `docs/scenarios.md`, `docs/PROGRESS.md`, `PROGRESS.md`

Coordinate with **Person 1** for Set A fixture metadata & `LiveSource` function signature, and **Person 2** for final eval numbers to mirror in `PROGRESS.md`.

---

## 2. Binding UI Rules (from `PROGRESS.md`)

Every UI edit must satisfy STUTHI's design rules:
- **New screens:** Write a **5-line direction and get STUTHI's approval** before writing code.
- **Text:** Lines ≤ 65 characters, two font families, bold (not italic).
- **Colour:** One accent (amber `#E8A33D`), WCAG AA contrast, never convey state by colour alone.
- **Motion:** Only `transform` and `opacity`, under 300 ms, respect `prefers-reduced-motion`.
- **Layout:** One focal point per screen, spacing in multiples of 4 px.
- **Controls:** ≥ 44 px touch targets, scale `0.96` on press, visible focus ring.

---

## 3. Tasks & Acceptance Checks

### Task 3.1 (P0/P1): B3 Human Baseline Protocol & Timed Sessions (`PRD.md` R1 & §8)
- **Why:** `PRD.md` requires substantiating the 15–45 min diagnosis bottleneck and measuring Kaval (`< 60 s`) against **B3 (human using Grafana only)** in 3–5 think-aloud sessions.
- **Work:**
  - Write `docs/b3-protocol.md` containing:
    - Think-aloud instructions and script (no hints, timer starts when alert appears, stops when participant names root-cause service + mechanism).
    - 3 selected scenarios covering distinct fault types (e.g., crash, latency cascade, bad config/decoy).
    - Grafana-only timing sheet (participant ID, role/experience, scenario, elapsed seconds, predicted service, correct Y/N, key friction points).
    - Bottleneck substantiation section citing the Google SRE book (*Emergency Response* chapter) and the team survey results (reporting true sample size `n` honestly).
  - Run **3 to 5 live sessions** with engineers/volunteers and log all rows (including misses/slow runs) in `eval/b3-results.md`.
- **Done when:** `docs/b3-protocol.md` and `eval/b3-results.md` document ≥ 3 completed sessions with mean/median diagnosis time compared against Kaval.

### Task 3.2 (P1): Upgrade Paste-an-Alert to Auto-Match Scenarios / Live Mode
- **Why:** Currently `Workspace.tsx` sends `alert_text` alongside the already-selected `scenario_id`, and `src/app/api/investigate/route.ts` rejects requests without `scenario_id` or full `telemetry` JSON. `docs/IMPLEMENTATION_PLAN.md` item 1.6 expects pasting an Alertmanager JSON or plain-text alert to match and start an investigation directly.
- **Work:**
  - Add a deterministic alert-matcher helper (e.g., in `src/app/api/investigate/route.ts` or `src/lib/match-alert.ts`) that parses Alertmanager JSON (`alerts[0].labels.service`, `alertname`, `annotations.summary`) or plain-text alert strings:
    - When `LiveSource` env vars are active (via **Person 1**'s `src/lib/sources/live.ts`) and `mode: "live"` is requested, fetch live telemetry.
    - Otherwise, match the alert text/labels to the best replay scenario in `SCENARIOS` (and return which scenario matched + why, or a clear `400` if no match).
  - Update the paste-an-alert form in `src/components/Workspace.tsx` so a user can paste an alert and click "Investigate" without pre-picking a scenario from the left list.
- **Done when:** Pasting an Alertmanager JSON snippet or plain-text alert into the UI directly selects/runs the matching investigation and renders the full verdict.

### Task 3.3 (P0): Provenance Badges (Set A Recorded vs. Set B Synthetic) & Live Mode Indicator
- **Why:** `PRD.md` and `README.md` require clearly labelling replay vs. synthetic vs. recorded vs. live telemetry on screen.
- **Work:**
  - Update `src/components/Workspace.tsx` (and `/api/scenarios` if needed) so each incident in the sidebar and header shows a clear, accessible badge: **Recorded** (Set A), **Synthetic** (Set B), or **Live** (`LiveSource`).
  - Once **Person 1** lands Set A fixtures, update `docs/scenarios.md` with a dedicated **Set A (Recorded)** table (ID, title, known cause, fault type, missing data, inject command, provenance).
  - Keep `PROGRESS.md` and `docs/PROGRESS.md` synchronized as team milestones close.
- **Done when:** Set A and Set B scenarios are visually distinguishable in the UI (without relying on colour alone) and documented in `docs/scenarios.md`.

### Task 3.4 (P2, Stretch): Cited Postmortem Draft (Direction 5)
- **Why:** Listed in `PROGRESS.md` item 6 and `docs/IMPLEMENTATION_PLAN.md` Phase 3.
- **Work:**
  - **Step 1 (Mandatory):** Write a 5-line UI direction for the postmortem view/drawer and get STUTHI's approval before coding.
  - **Step 2:** Generate a Markdown postmortem draft from the verdict (`top`, verified `claims` with ledger citations, `uncertainty`, `action`, and `.kaval/audit.jsonl` timestamps/decisions).
  - **Step 3:** Track a **reviewer-edit counter** (number of edits/lines changed by the engineer before copying/exporting) so human review is measurable.
- **Done when:** One click drafts an editable, cited postmortem from a completed investigation and logs reviewer edits.

### Task 3.5 (P2, Stretch): Slack Approve / Block Card
- **Work:** Add an optional webhook formatter/endpoint that posts a concise incident card (verdict summary, confidence, citations count, dry-run diff) with Approve / Block actions routed through `checkPolicy()` and `approvalToken()`.

---

## 4. Handoffs & Timeline

| Window | Deliverable | Coordinates With |
|---|---|---|
| **Days 1–3 (1–3 Dec)** | `docs/b3-protocol.md` + standalone paste-an-alert matching in `/api/investigate` & UI | **Person 1** (for `LiveSource` hook) |
| **Days 4–7 (4–7 Dec)** | Run 3–5 B3 sessions (`eval/b3-results.md`); add Recorded vs. Synthetic UI badges; update `docs/scenarios.md` | **Person 1** (Set A fixture list) |
| **Days 8–11 (8–11 Dec)** | Sync `PROGRESS.md` / `docs/PROGRESS.md` with **Person 2**'s eval numbers; 5-line direction for Postmortem | **Person 2** (eval tables) |
| **14–27 Dec** | Postmortem draft + reviewer-edit counter; Slack card (stretch); Finale rehearsal | Full team |

---

## 5. Non-Negotiable Rules

- **UI gate:** Never add a new screen without STUTHI's approved 5-line direction. Run contrast, target-size (44 px), and reduced-motion checks on every UI change.
- **Truth isolation:** Never show ground truth (`scenario.truth`) in the UI before the engineer clicks Confirm / Correct / Reject.
- **Human-in-the-loop:** Never call a verdict "confirmed" in UI copy until an engineer confirms it.
