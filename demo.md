# Demo Kaval with Atlas Travel

**Give the judge the Atlas tab. Keep the Kaval tab for the engineer.** Start with a working checkout, break it with a local release, and let the judge retry the same quote after approval. In the longer demo, prove that the original failure cannot be released again.

[Open Atlas Travel](http://127.0.0.1:4280) · [Open Kaval Recovery lab](http://127.0.0.1:3280/recovery) · [Architecture and troubleshooting](docs/PHASE2.md)

## Before the judges arrive

Use Node.js 24, npm and Git. To set up a separate copy from GitHub for the first time, run the following from a folder where you want a new checkout.

```sh
git clone --single-branch --branch feature/phase-2-checkout-recovery https://github.com/stuthir26-cmyk/KAVAL.git KAVAL-phase2
cd KAVAL-phase2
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
