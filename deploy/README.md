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

To open Kaval and the shops from another laptop on the same Wi-Fi, start with `npm run kaval -- --share` and use the addresses it prints. Traffic is plain HTTP, so prefer your own hotspot to a shared network.

Kaval is at http://127.0.0.1:3290 for everyone. The access code decides which company opens. Each company has its own Kaval process, data and restricted cluster account, so one cannot see the other.

## Break something

| Fault | Atlas Travel | Night Shift | What Kaval offers |
|---|---|---|---|
| Release with a code bug | `./demo/break-atlas-code.sh` | `./demo/break-nightshift-code.sh` | Undo, then Gemini's patch |
| Wrong payment address | `./demo/break-atlas-config.sh` | `./demo/break-nightshift-config.sh` | Undo |
| Payment switched off | `./demo/break-atlas-down.sh` | `./demo/break-nightshift-down.sh` | Switch it back on |

`./demo/list.sh` shows every fault, including wrong databases, missing settings, services switched off and false clues.

The scripts refuse to run within 4 minutes of a change, because Kaval needs a normal baseline to compare with. `--force` skips that.

Both releases pass their own tests and contain a planted bug. Approve the undo first. Once the service has recovered, approve Gemini's patch.

## Go back to normal

```bash
./demo/reset.sh
```

## Limits

- Gemini may patch one file per company (`patch` in `companies.json`). Each needs its own tests and a rules file written by people (`*.contract.mjs`).
- Seats sold in Night Shift stay sold. Rehearsal traffic never takes a real seat.
