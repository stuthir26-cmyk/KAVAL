# Finale: the live, working prototype

One closed loop on a real Kubernetes cluster on the demo laptop. Someone breaks the shop,
a real alert fires, and Kaval starts investigating by itself. An approver approves on
their phone, Kaval applies the fix, and Kaval checks that the shop recovered.

The Vercel site stays as the public replay demo. Live mode runs only inside the cluster.

## What is in this folder

| File | What it does |
|---|---|
| `install.sh` | One repeatable install: kind cluster, OTel Demo 2.1.3 (pinned by checksum), monitoring overlays, secrets, Kaval |
| `collector-config.yaml` | Collector: span metrics every 15 s (not 60 s), plus the `k8s_cluster` receiver for "copies running" |
| `prometheus-config.yaml` | Rules every 15 s; three alerts that fire after 30 s; alerts sent to Alertmanager |
| `alertmanager.yaml` | Sends alerts to Kaval's webhook with a shared secret; 10 s grouping |
| `kaval.yaml` | Kaval in its own namespace with a restricted account and permanent storage |
| `Dockerfile` | Kaval's container (Next.js standalone server plus kubectl) |
| `expose.sh` | Shop on :8080 (with `/grafana` and `/jaeger/ui`), Kaval on :3000 |
| `prefetch-images.sh` | Downloads every image in advance, for a Wi-Fi-off start |

The drills are in `drills/`, outside Kaval, so nobody can say Kaval knew the answer.

## Kaval's account: what the cluster allows

Kaval may read Deployments, ReplicaSets, pods and events in `otel-demo`, and change
Deployments there (undo to a revision, scale). It may not delete anything, read Secrets or
ConfigMaps, or touch any other namespace. The cluster enforces this. Check it yourself:

```bash
kubectl auth can-i delete deployment -n otel-demo --as=system:serviceaccount:kaval:kaval   # no
kubectl auth can-i get secrets -n otel-demo --as=system:serviceaccount:kaval:kaval         # no
kubectl auth can-i patch deployment -n otel-demo --as=system:serviceaccount:kaval:kaval    # yes
```

In the Live view, "Ask the cluster to let Kaval delete payment" runs a server-side trial
delete as Kaval and shows the cluster's refusal.

## Install (demo laptop, 16 GB RAM, Docker with 11 to 12 GB)

Needs Docker, kind, kubectl, openssl and curl. On Windows, run it inside WSL 2.

```bash
./deploy/finale/install.sh
```

The first run writes `deploy/finale/.secrets.env` and `deploy/finale/access-codes.txt`.
Both are git-ignored. Put your Gemini key in `.secrets.env`, edit names and codes in
`access-codes.txt` (one person per line: `name role code`, role `approver` or `viewer`),
then:

```bash
./deploy/finale/install.sh secrets
./deploy/finale/expose.sh
```

Open http://localhost:8080 (shop) and http://localhost:3000 (Kaval). Sign in to Kaval
with your code. Live incidents appear above the replay list.

Version 2.1.3 of the demo has no AI-chat services to turn off. The install sets 20
simulated shoppers and turns off simulated browsers.

**Done when:** a purchase works, Grafana (http://localhost:8080/grafana) shows traffic,
and no alert fires for 15 minutes.

**For the venue:** run `./deploy/finale/prefetch-images.sh`, restart the laptop with
Wi-Fi off, and confirm the shop still starts. Only Gemini and the public link need the
internet. For phones, start a Cloudflare quick tunnel per port after the last restart,
then make the QR codes (the address changes on every restart):

```bash
cloudflared tunnel --url http://localhost:3000
cloudflared tunnel --url http://localhost:8080
```

Set `KAVAL_COOKIE_SECURE=true` on Kaval when it is served over the https tunnel.

## The loop, step by step

1. Prometheus fires `HighErrorRate`, `SlowResponses` or `NoCopiesRunning` after 30 s.
2. Alertmanager waits 10 s to group them, then calls `POST /api/live/alert` with the
   shared secret. Repeat alerts fold into the open incident.
3. About 45 s later, with enough data in the window, Kaval collects the last 10 minutes
   (metrics, logs, traces, Kubernetes events, and its own change records) and investigates.
4. With a recorded change, Kaval proposes the exact undo: `rollout undo --to-revision=N`,
   or scale back to the earlier number of copies. With no change (a code fault), it
   proposes no fix and hands over to a person.
5. An approver taps **Approve and apply**. Kaval refuses if the service changed after
   the proposal, runs a server-side trial, then applies.
6. Recovered = 60 s back to normal. After 3 minutes without recovery, Kaval says so and
   offers to undo its own fix.

Kaval's change watcher reads every Deployment every 5 s and records version, setting,
memory or CPU limit, and number of copies, with old and new values and revision numbers.
Changes Kaval makes itself are marked, so the next investigation never suspects them.

## Drills

```bash
drills/drill.sh L1     # checkout gets a wrong payment address  -> undo checkout
drills/drill.sh L2     # payment switched off                    -> scale payment to 1
drills/drill.sh L3     # cart memory limit cut (CART_MEM=70Mi)   -> undo cart
drills/drill.sh L4     # catalog CPU limit cut (CATALOG_CPU=15m) -> undo product-catalog
drills/drill.sh L5     # shop's built-in payment failure         -> no fix; hand over
drills/drill.sh decoy  # broken email version, 30 s after the fault (harmless)
drills/drill.sh reset all
```

Tune L3 and L4 with `CART_MEM` and `CATALOG_CPU` until the fault is clear but the
service still starts.

## Live evaluation (overnight)

```bash
KAVAL_URL=http://localhost:3000 KAVAL_CODE=<an approver code> npm run drills -- L1 L2 L3 L4 L5 --repeat 3
npm run eval:live
```

Each run waits 8 quiet minutes, breaks the shop, adds the decoy, waits for the real
alert and Kaval's verdict, approves (never on L5), measures recovery and resets. Each
run is saved as a recorded incident in `src/fixtures/recorded/`, and
`eval/live/results.md` reports Kaval live, Kaval on rules only, B2 and B3 ("latest
change wins") on the same windows, with medians and every miss. Live results stay in
their own table.

## Before every judging slot

Leave the shop untouched for 8 minutes, confirm no alert is firing, and place one test order.

## Settings Kaval reads in the cluster

| Name | Notes |
|---|---|
| `KAVAL_LIVE=true` | Turns on the watcher, the webhook and the Live view |
| `KAVAL_SECRET` | Required in live mode (32+ characters). Kaval refuses to change the cluster without it |
| `KAVAL_WEBHOOK_TOKEN` | Shared secret with Alertmanager |
| `KAVAL_ACCESS_CODES` | `Name:role:code,...` (made by install.sh from access-codes.txt) |
| `KAVAL_SHOP_URL` | Where evidence links open Grafana and Jaeger (default http://localhost:8080) |
| `KAVAL_INVESTIGATE_DELAY_S`, `KAVAL_RECOVER_S`, `KAVAL_GIVE_UP_S` | 45, 60 and 180 by default |
