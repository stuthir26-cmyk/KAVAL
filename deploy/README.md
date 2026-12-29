# Two shops on Kubernetes, one Kaval

Atlas Travel and Night Shift run on Kubernetes, each in its own namespace with its own Prometheus and Jaeger. Kaval runs outside the cluster, on another laptop or on the same one. Everything is fictional: customers, cards, policies and tickets.

## Start with two laptops

Both need Node 24, this repo and `npm install`, and must be on the same network.

**Shops laptop** (also needs Docker, kind and kubectl):

```bash
npm run shops:up           # first time only: creates the cluster and puts both shops on it
npm run shops              # leave it running; it prints the command for the other laptop
```

**Kaval laptop** (also needs kubectl, `GEMINI_API_KEY` in `.env.local`, and Docker for code patches):

```bash
npm run build
npm run kaval -- --join <code from the shops laptop>
```

After that, `npm run kaval -- --join` uses the same code again. A new wifi usually means a new address, so copy the command again.

- **Cannot reach the shops laptop?** Allow Node through its firewall when asked (port 4500). Venue wifi often blocks laptops from each other, so use a phone hotspot.
- **Clocks:** both laptops need automatic time. Kaval warns if they differ.
- **Safety:** only port 4500 is open, encrypted with the key in the code. Prometheus, Jaeger and the cluster's admin sign-in stay on the shops laptop. Anyone with the code gets what Kaval gets, so do not show it on a projector. To cancel it, delete `.kaval/link.key` on the shops laptop and start again.
- The fault scripts below run on the **shops laptop**.

## Start with one laptop

```bash
npm run shops:up           # first time only
npm run build
npm run kaval              # both shops; "npm run kaval -- nightshift" for one
```

## Open it to other devices

Add `--lan` on the Kaval laptop, with one laptop or two:

```bash
npm run kaval -- --lan
npm run kaval -- --join --lan
```

`--share` does the same but keeps Prometheus and Jaeger private.

It prints an address for Kaval, both shops, both Prometheus and both Jaeger that works on any phone or laptop on the same network. Allow Node through the firewall when asked. Kaval still needs an access code. The shops, Prometheus and Jaeger have no sign-in, and nothing is encrypted, so use your own hotspot or a network you trust. A new network means a new address, so start it again.

## Addresses

They are the same on both laptops. Without `--lan` they open only on the laptop itself.

| | Atlas Travel | Night Shift |
|---|---|---|
| Shop | http://127.0.0.1:8088 | http://127.0.0.1:8089 |
| Prometheus | http://127.0.0.1:9390 | http://127.0.0.1:9391 |
| Traces (Jaeger) | http://127.0.0.1:16686 | http://127.0.0.1:16687 |
| Access codes, on the Kaval laptop | `.kaval/atlas/access.txt` | `.kaval/nightshift/access.txt` |

Kaval is at http://127.0.0.1:3290 on its own laptop. It beeps when an incident is created, gets its verdict or recovers. Click once on the page after opening it, because browsers block sound until then. The access code decides which company opens. Each company has its own Kaval process, data and restricted cluster account, so one cannot see the other.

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
