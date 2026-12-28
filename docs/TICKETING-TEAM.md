# Night Shift · team handoff

The whole implementation and preventive fix are on **feature/phase-2-ticketing** in KAVAL. This is the single branch used by the three teammates. Leave `main` and the existing insurance branch alone. Use Node.js 24, npm and Git.

~~~sh
git clone --single-branch --branch feature/phase-2-ticketing https://github.com/stuthir26-cmyk/KAVAL.git KAVAL-ticketing
cd KAVAL-ticketing
npm ci
npm run phase2
~~~

For an existing checkout, preserve any local edits before switching. If you cloned a single team branch, fetch the consolidated branch explicitly with `git fetch origin refs/heads/feature/phase-2-ticketing:refs/remotes/origin/feature/phase-2-ticketing`. Switch to the local feature branch or track that remote ref. Pull with `--ff-only` before new work.

| Owner | Area | Check |
| --- | --- | --- |
| Demo lead | eval/ticketing | Predict the healthy, delayed and competing checkout results. Compare them with the recorded evidence. |
| Backend | lab/ticketing/server and lab/ticketing/release | Confirm the ordinary publisher rejects short holds and that a rehearsal cannot take a sold seat. |
| Frontend | lab/ticketing/site | Exercise seat changes, expiry, retry and ticket download on desktop and mobile. |

Use the integration tests and [demo guide](../demo.md) before a rehearsal. If a check fails, share the run, release and request IDs without access codes. Never commit the contents of .kaval.

## Customer service contract

The service runs separately on loopback, by default port 4283. It serves its own site. All times are Unix milliseconds. See [shared definitions](../lab/ticketing/contract.ts).

- GET /api/seats returns the rehearsal ID, server time, event, active release, held seats and sold seats. Poll for changes. Reset local selection when the run changes.
- POST /api/hold accepts JSON with run, seat and a private, per-tab shopper UUID called key. Use the same key for a retry. Return hold, booking, created, expires, seat, seconds and version. A seat already held or sold gives HTTP 409.
- POST /api/relinquish releases only the requesting shopper’s own unconfirmed hold. Supply run, key and hold. A completed ticket cannot be cancelled this way.
- POST /api/confirm accepts run, key and hold. Return a confirmed or expired attempt including ref and booking. A confirmed attempt also has a ticket. Sending the same confirmation twice gives the same result. Expired attempts are recorded by the server. The browser never decides whether to sell a seat.
- A key identifies a single booking. Start another purchase with a fresh key. Never send keys to the monitor or log them. No real money or personal data is involved.

## Checkpoints

By hour two the failed request and Kaval incident must match. By hour four show a refused write, grant, restricted repair and a real retry. By hour six test the permanent correction, recheck Atlas and freeze features. Use the last two hours for blind checks, a reset, both pitches and an offline backup. When blocked, share the run, release, request ID, expected result and actual result. Exclude secrets.
