# Two companies on Kubernetes, one Kaval

Kaval runs on the laptop, outside the cluster. Atlas Travel and Night Shift run inside it, each in its own namespace with its own Prometheus and Jaeger. Everything is fictional: customers, cards, policies and tickets.

## Start

```bash
npm run nightshift:up      # first time only: builds Night Shift and puts it on the cluster
npm run build
npm run kaval              # both companies; "npm run kaval -- nightshift" for one
```

| | Atlas Travel | Night Shift |
|---|---|---|
| Shop | http://127.0.0.1:8088 | http://127.0.0.1:8089 |
| Traces | http://127.0.0.1:16686 | http://127.0.0.1:16687 |
| Access codes | `.kaval/atlas/access.txt` | `.kaval/nightshift/access.txt` |

Kaval is at http://127.0.0.1:3290 for everyone. The access code decides which company opens. Each company has its own Kaval process, data and restricted cluster account, so one cannot see the other.

## Break something

Wait about 6 minutes after a deploy, so Kaval has a normal baseline to compare with.

```bash
npm run atlas:release -- offer              # Atlas: Signature plan prices crash
npm run nightshift:release -- frontrow      # Night Shift: seat holds end after 0.3 to 0.6 s
```

Both releases pass their own tests and contain a planted bug. Approve the undo first. Once the service has recovered, approve Gemini's patch.

## Go back to normal

```bash
kubectl --context kind-atlas -n atlas set image deployment/pricing pricing=atlas:v5
kubectl --context kind-atlas -n nightshift set image deployment/seats seats=nightshift:v1
```

## Limits

- Gemini may patch one file per company (`patch` in `companies.json`). Each needs its own tests and a rules file written by people (`*.contract.mjs`).
- Seats sold in Night Shift stay sold. Rehearsal traffic never takes a real seat.
