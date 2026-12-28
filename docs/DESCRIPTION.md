# Kaval: find the cause, show the evidence

**Kaval** (Kannada and Tamil for "guard") is an incident investigator for on-call SREs. It works like a careful senior engineer. It lists the services that could be at fault, tries to prove each one innocent, and shows only the cause that survives. Every claim links back to the exact log line, metric window, trace span or change record behind it. Nothing in the system changes until an engineer approves it.

**Short description (for the repo's About field):**
Gemini-powered incident investigator: rules out suspects one by one, cites the telemetry behind every claim, and changes nothing without approval.

## Why

When one service breaks, its callers break too, and the on-call engineer gets an alert storm. We assume the first 15 to 45 minutes go to finding which service broke first; we have not validated that yet. AI tools that read raw logs tend to blame the loudest service and cite nothing, so the engineer can't trust them at 2 AM.

## What it does

1. **Takes an alert.** Pick an incident from the inbox or paste one.
2. **Ranks suspects** by which service left its normal band first, demoting services whose dependencies broke earlier.
3. **Gemini proposes competing causes**, each with a test that would prove it wrong. It runs those tests itself through read-only tool calls on metrics, logs, traces and change events.
4. **Strikes out** every cause that fails its test, with the reason.
5. **Shows the verdict** with confidence, uncertainty and claims tagged like `E-07`. Each tag opens the raw telemetry. A code-level citation lock greys out any claim whose evidence doesn't check out.
6. **Proposes one safe fix** as a dry run. The engineer approves or blocks it, and confirms, corrects or rejects the diagnosis. Every decision is audited.

## Built for

CodeRed '26, NTT DATA (Niveus) Track, PS 02: AI Incident Investigation for Cloud-Native Systems.

## Stack

Next.js 16 and TypeScript. Gemini via the `@google/genai` SDK. Replays use an Online Boutique model with synthetic faults. Live mode targets the OpenTelemetry Demo, with no recorded faults yet. Telemetry comes from Prometheus, Jaeger and OpenSearch, with Chaos-style and flagd fault injection. It runs on localhost or Vercel.

## Status

This is a prototype. It is not autonomous and not production-ready. The evaluation reports every scenario, including misses, against named baselines. See `eval/results.md` and `eval/gemini/COMPARISON.md`.

**Suggested GitHub topics:** `sre`, `incident-response`, `root-cause-analysis`, `gemini`, `observability`, `opentelemetry`, `nextjs`, `hackathon`
