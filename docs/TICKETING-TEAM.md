# Night Shift · team handoff

Work in the existing KAVAL repository. Use Node 24 and Git. Start each work branch from the same integration commit. Pull integration updates before editing. Target every team change at `feature/phase-2-ticketing`. Keep both `main` and `feature/phase-2-checkout-recovery` untouched. Never include access codes or .kaval data in commits.

| Who | Branch and ownership | First check |
| --- | --- | --- |
| Demo lead | `team/ticketing-eval` · eval/ticketing | Write the expected results for a healthy customer, a timed-out hold and two competing shoppers before looking at Kaval’s answer. |
| Backend | `team/ticketing-service` · lab/ticketing/server and lab/ticketing/release | Hold B12 in one browser. Refuse a second hold. Let the first expire. Confirm that a late confirmation cannot take a seat away from its new owner. |
| Frontend | `team/ticketing-ui` · lab/ticketing/site | Connect a keyboard-accessible seat map, countdown, failure message, retry and receipt. Preserve the same booking ID on retry. |
| Integration | `feature/phase-2-ticketing` · shared types, Kaval, scripts and launcher | Connect a real failed confirmation to its release. Prove a narrow repair, show the customer’s retry, test the corrective change and release it locally after a second approval. |

## Common starting point

```sh
git fetch origin
git switch --track origin/team/ticketing-ui
git merge --ff-only origin/feature/phase-2-ticketing
npm ci
npm run phase2
```

Replace the branch on the second line with your own. For an existing local branch use `git switch <branch>`. Fast-forward before starting your own commits. Once work diverges, coordinate integration with the owner. The integration branch includes a working reference implementation. Keep changes small and use the paths above. The integration owner coordinates shared dependencies, contracts and launcher changes.

## Customer service contract

The service runs separately on loopback, by default port 4283. It serves its own site. All times are Unix milliseconds. See [shared definitions](../lab/ticketing/contract.ts).

- GET /api/seats returns the rehearsal ID, server time, event, active release, held seats and sold seats. Poll for changes. Reset local selection when the run changes.
- POST /api/hold accepts JSON with run, seat and a private, per-tab shopper UUID called key. Use the same key for a retry. Return hold, booking, created, expires, seat, seconds and version. A seat already held or sold gives HTTP 409.
- POST /api/confirm accepts run, key and hold. Return a confirmed or expired attempt including ref and booking. A confirmed attempt also has a ticket. Sending the same confirmation twice gives the same result. Expired attempts are recorded by the server. The browser never decides whether to sell a seat.
- A key identifies a single booking. Start another purchase with a fresh key. Never send keys to the monitor or log them. No real money or personal data is involved.

## Checkpoints

By hour two the failed request and Kaval incident must match. By hour four show a refused write, grant, restricted repair and a real retry. By hour six test the permanent correction, recheck Atlas and freeze features. Use the last two hours for blind checks, a reset, both pitches and an offline backup. When blocked, share the run, release, request ID, expected result and actual result. Exclude secrets.
