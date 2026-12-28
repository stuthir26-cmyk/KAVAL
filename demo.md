# Demo Kaval with Night Shift and Atlas Travel

Night Shift is a separate ticketing service with its own inventory, reservation policy and release history. Kaval and the two sites run on one laptop. This rehearsal uses fictional bookings and local deployment. No live customer or payment account is connected.

## Start the ticketing rehearsal

Use Node.js 24, npm and Git. Use a fresh checkout to keep the Atlas branch intact.

~~~sh
git clone --single-branch --branch feature/phase-2-ticketing https://github.com/stuthir26-cmyk/KAVAL.git KAVAL-ticketing
cd KAVAL-ticketing
npm ci
npm run build
npm run phase2 -- --built
~~~

Open [Kaval ticketing](http://127.0.0.1:3280/recovery/tickets). Before sharing your screen, sign in with the **last field** of the Operator line in `.kaval/phase2/access.txt`. Observer access is read only. Keep the access file private.

Choose **Open box office** once to launch [Night Shift](http://127.0.0.1:4283) in a separate tab. Use Kaval for monitoring and repairs, and Night Shift for all customer actions. **Keep the original Night Shift tab open through the retry.** Opening another tab starts a different shopper session.

If your original lab is already running, start the new build in PowerShell with the lines below. Use [Kaval on 3290](http://127.0.0.1:3290/recovery/tickets), [Night Shift on 4293](http://127.0.0.1:4293) and [Atlas on 4290](http://127.0.0.1:4290).

~~~powershell
$env:KAVAL_APP_PORT = "3290"
$env:KAVAL_LAB_PORT = "4290"
npm run phase2 -- --built
~~~

## The 90-second run

1. **Kaval** — Choose **Connect Night Shift** to monitor the preconfigured service. For a fresh run, archive any completed rehearsal with **New rehearsal** first. Optionally confirm a different seat in Night Shift and choose **Book another seat** to show a healthy checkout.
2. **Kaval** — Choose **Publish test release** with 3 seconds. This runs the historical validator only for a new local rehearsal.
3. **Night Shift** — Select **B12**, then **Hold B12**. Wait until the countdown reaches zero and click **Confirm booking**. Note the booking reference on the expired hold.
4. **Kaval** — Match the failed booking reference and compare the replay of the same delay against the 3-second and 300-second releases. Choose **Test denied write** and check Activity. Choose **Grant one restore**, then **Approve & restore**. Only new holds change to 300 seconds. The entrance label stays unchanged.
5. **Kaval** — Choose **Verify with test booking**. The test uses separate inventory. Show that the service is verified while the customer is still pending.
6. **Original Night Shift tab** — Choose **Retry B12**, then **Confirm booking**. Match the original booking ID and the new ticket number with **Customer recovery** in Kaval.
7. **Kaval** — Choose **Prepare correction**. Inspect both edits and the red and green checks. **Approve local release** runs the checks again. Choose **Publish release** with 13 seconds. Read the rejection and compare the unchanged active version with the Night Shift footer.

## The longer run

- Let a judge choose a different short duration. Use a second, different unsafe integer from 1 through 29 for regression testing. The UI checks the previous release and elapsed time. A slow customer on an otherwise healthy release should receive no proposed repair.
- For contention, use a second independent browser after the first hold expires. Buy B12 after the restore. The original customer must choose an available seat such as B11. Confirm **Rebooked** in Kaval. A repeat confirmation returns the original ticket.
- Show the approval log, independent verification and exact source changes. Try 30 seconds through the normal publisher after the protected release. A fresh booking should succeed. Export the audit with the download icon. Follow the Atlas link to show separate incident histories.
- Explain the boundary. Kaval supports two configured local services and specific repairs. The service owns seat assignments. Gemini can propose the restored duration and an approved validator condition. Tests and policy are independent. If no key is set, the model is unavailable or its output is invalid, the review labels the local rule. The app never executes arbitrary model code.
- If the local checks fail, stop and inspect the evidence. A failed source review leaves the runtime restoration intact. Use **New rehearsal** to archive the run and clear test inventory. Never reset an active judging run by accident.

## Reproduce the source review

Run `npm run test:ticketing` for the independent ticketing suite, `npm run test:phase2` for Atlas, then `npm test`, `npm run lint` and `npm run build`. Close any server using the same build directory before rebuilding.

Run `npm run review:ticketing` after preparing a verified correction. This exports a Markdown packet under `.kaval/phase2/ticket-reviews/` with the tested diff, timings and verdicts. It never creates branches, pushes or changes GitHub.

The correction from [review #5](https://github.com/stuthir26-cmyk/KAVAL/pull/5) lives on `feature/phase-2-ticketing` alongside the complete app. The default configuration is 300 seconds. Normal publishing rejects holds below 30 seconds. The local rehearsal alone can load the historical policy on a fresh baseline. The GitHub link describes the recorded three-second example. A new rehearsal has its own local proof.

[Team handoff and API](docs/TICKETING-TEAM.md) · [Independent checks](eval/ticketing/README.md)

# Demo Kaval with Atlas Travel

**Give the judge the Atlas tab. Keep the Kaval tab for the engineer.** Start with a working checkout, break it with a local release, and let the judge retry the same quote after approval. In the longer demo, prove that the original failure cannot be released again.

[Open Atlas Travel](http://127.0.0.1:4280) · [Open Kaval Recovery lab](http://127.0.0.1:3280/recovery) · [Architecture and troubleshooting](docs/PHASE2.md)

## Before the judges arrive

Use Node.js 24, npm and Git. To set up a separate copy from GitHub for the first time, run the following from a folder where you want a new checkout.

```sh
git clone --single-branch --branch feature/phase-2-ticketing https://github.com/stuthir26-cmyk/KAVAL.git KAVAL-ticketing
cd KAVAL-ticketing
npm ci
npm run build
```

If the branch is already installed and built, start here from the project root. Keep this terminal open.

```sh
npm run phase2 -- --built
```

1. Open Kaval. With screen sharing off, open `.kaval/phase2/access.txt` in the same project. Copy only the last field of the **Operator** line into **Team access code**. Choose **Enter workspace**. The Observer code is for viewing.
2. Choose **Live session** in the history menu. If there's a previous drill, use the circular arrow **New rehearsal** and confirm. Wait for 24 healthy checks, about 30 seconds. The **Publish test release** button should be enabled.
3. Choose **Open Atlas**. Place the two windows side by side. For a control purchase, select a plan, choose **Review quote**, then **Pay**. Show the test policy number and choose **Start another quote**.
4. Select **Explorer** and choose **Review quote · ₹1,199**. Stop on **Review & pay**. Leave this tab open throughout the repair.

Atlas uses a fictional traveller, a test card and a local provider. No money moves. The demo works with local rules. Gemini is optional. No cloud account or Kubernetes cluster is needed for this flow.

## Short demo • 2–3 minutes

> “The last checkout worked. Here's a customer about to buy a policy. I'll publish a release while they're on the payment page. Watch what happens to this exact purchase.”

| Time | Who clicks what | What to show |
| --- | --- | --- |
| 0:00 | **Engineer** · In Kaval choose **Wrong payment route** and **Publish test release**. | Checkout starts returning 404 while the payment provider stays healthy. The incident opens on a failed purchase. |
| 0:20 | **Judge** · Click **Pay ₹1,199** on Atlas. | Atlas keeps the quote and displays a support reference beginning with `REQ-`. Leave this tab open. |
| 0:40 | **Engineer** · Match that reference in Kaval and open **Evidence**. | Expand the checkout log and configuration change. The new path `/v2/authorize` returns 404. The previous path was `/v1/authorize`. The newer storefront change only renamed the help link. |
| 1:10 | **Engineer** · Return to **Overview**, point to both revisions, then choose **Approve and apply**. | Kaval checks the earlier routes in test mode and restores the running configuration. The dashboard says **Change applied**. Verification is still pending. |
| 1:40 | **Judge** · Wait for **Checkout is available again** and choose **Retry payment** on that same Atlas page. | Match the policy number on Atlas with **Checkout verified** in Kaval. Verification requires the affected quote and three healthy checks. |
| 2:10 | **Engineer** · Show **Customer impact** and the failed check counts before and after rollback. | One affected quote was recovered. The premium is an estimate of value at risk. It is never a real charge. |

**Stop here for a short slot.** “You just completed the purchase that failed a moment ago. We can trace that recovery back to the failed request and the engineer who approved the change.”

## Extended demo • 5–8 minutes total

Continue on **the same live incident**. Skip **New rehearsal** until the end.

1. **Reproduce the failure.** Open **Release review** and click **Prepare diff and run tests**. Expand **Failed · Original**. Show the original HTTP 404 and exit 1, even though the running checkout is already healthy.
2. **Review the correction.** Show the two Git revisions and the changes to `routes.json`, `validate.mjs` and `regression.mjs`. The candidate restores the correct path and probes the provider contract before activation. The same tests pass on the candidate with exit 0.
3. **Approve separately.** Choose **Approve and release**. Kaval checks the reviewed revision again and reruns its tests. Compare the running version with the release printed in the Atlas footer.
4. **Challenge the fix.** Choose **Try the faulty release again**. Look for **Release blocked** and the rejected route. Check that the running revision stays the same.
5. **Prove it on the customer site.** Choose **Start another quote** in Atlas. Pick a different plan, review it and pay. Under **Release decision** show **Fresh purchase confirmed** and the new policy number.
6. **Show the audit trail.** In **Activity**, assign an owner, attach the original support reference and add a handoff note. Download **Postmortem**. It includes both decisions, request IDs, revisions, timings and test output. **Pull request draft** downloads the source review.

> “The rollback got the customer through checkout. The tested change then refused the same bad release. A fresh purchase succeeded on the protected version.”

The insurer's release history lives in its own local Git repository per rehearsal. **Approve and release** changes the local insurer only. It never pushes code to GitHub or changes the Kaval branch.

## Judge challenges

- **“Where did the fix happen?”** Show the running revision in the Atlas footer, the changed provider path in Kaval and the matching receipt in both windows.
- **“Can it just guess the newest deployment?”** Open **Evaluation** and compare the newest storefront change with the route identified from requests and checks. Show Gemini results only if the comparison actually ran.
- **“What if I decline?”** Before approving, choose **Block**. Retry the same quote and show that it still fails. Select **Reopen decision** and resume. Multiple failures of one quote count that premium once.
- **“Can I try another failure?”** After the demo, choose **New rehearsal**, create a fresh quote and wait for the baseline. Try **Wrong policy route**, **Two independent failures** or **Blind drill**.
- **“How would a real insurer connect?”** A team would connect its telemetry, map requests to release revisions and grant limited repair permissions. This demo implements that integration for Atlas and a predefined route correction. An operator login alone grants no access to a customer's systems.

## Reset and fallback

- To repeat, switch back to **Live session**, choose **New rehearsal**, then start a new Atlas quote. Keep the old incident in history. Proposals expire ten minutes after the first failed purchase.
- If verification stalls, check that the judge retried the original quote. A different quote cannot verify it. If a test fails, keep the recovered version running and inspect the failure.
- With the local servers running, choose **Recorded drill** in the history menu or search for `REQ-C4FC80DB`. Identify it as a previous run. Show **Evidence**, **Release review** and the two receipts. Keep a downloaded postmortem handy in case the laptop cannot run the servers.
- Stop the launcher with Ctrl+C. Rebuild with `npm run build` after changing the Next.js app.
