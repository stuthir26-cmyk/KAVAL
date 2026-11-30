# Direction 5: Cited Postmortem Draft (5-Line UI Spec)

1. **Where it lives:** An inline collapsible drawer inside the existing verdict sidebar (`col-side`, below Diagnosis), keeping one screen and one primary focal point.
2. **What it shows:** A read/editable Markdown draft pre-filled from the verdict (`top`, verified `[E-xx]` claims, ruled-out suspects, action diff, and audit log timestamps).
3. **Human control:** Displays a live `reviewer edits` counter alongside a 44 px **Copy draft** button and an optional **Save to audit log** action.
4. **Tokens & motion:** Uses existing `--surface`/`--bg` graphite surfaces, `#E8A33D` amber focus/primary cues only, ≤ 65-ch measure, bold over italics, and zero new animation.
5. **Honesty guard:** Unverified claims are excluded or explicitly flagged `[UNVERIFIED]`, and draft status reads `"Draft — requires human review"` until edited/copied.
