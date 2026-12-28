# Atlas Travel × Kaval

**Pitch for the judge**

> A checkout alarm tells an engineer that something went wrong. The customer wants to know whether their purchase can go through. Try this quote. We'll trace that exact failure, restore the service with your approval, and prove the fix on the same page. Then we'll try to ship the bug again.

Atlas is an independent, fictional travel insurance app with its own HTTP server, checkout, SQLite database and test payment service. It never charges a card or creates real cover. This is a local demonstration of route repair. The public Kaval replay and the Kubernetes integration run separately.

## Prepare the laptop

Use Node 24, npm and Git. From the root of this feature branch, install and build before travelling to the venue.

```sh
npm ci
npm run build
npm run phase2 -- --built
```

For development use `npm run phase2` instead. Stop the launcher with Ctrl+C. Rebuild after editing the Next app. Give the launcher about 30 seconds to collect the 24 healthy baseline readings. Keep the terminal open.

1. Open [Kaval Recovery lab](http://127.0.0.1:3280/recovery). In the local file `.kaval/phase2/access.txt`, copy only the last field of the Operator line. Observer can inspect evidence without approving releases. Keep codes private. A restart invalidates signed sessions.
2. Choose **Open Atlas** or open [Atlas Travel](http://127.0.0.1:4280) in a separate window. Keep the windows side by side. The Atlas tab retains the current quote across reloads.
3. Confirm green checks. If you want a successful control purchase, buy a test policy now and choose **Start another quote**. Choose **Explorer** and **Review quote**. Leave it on **Review & pay**.
4. Check the status reads **Monitoring** and **Publish test release** is enabled. To rehearse again, use the circular arrow **New rehearsal** in the live session. It archives the incident, starts an isolated release history and collects a new baseline. Begin a fresh quote after each reset.

The launcher binds to 127.0.0.1. Ports 3280, 4280, 4281 and 4282 serve the operator, insurer, provider and monitor. If occupied, set `KAVAL_APP_PORT` and `KAVAL_LAB_PORT` before launching. The latter also reserves the next two ports. Use a separate `KAVAL_LAB_DIR` for any second instance. Use the printed addresses exactly.

## Short demo • 2–3 minutes

| Time | What to show |
| --- | --- |
| 0:00 | Give the judge the Atlas tab. Show the initial quote. In Kaval choose **Wrong payment route** and **Publish test release**. |
| 0:25 | Ask the judge to click **Pay**. Read the support reference together. Keep the failed checkout open. Kaval opens one incident for the rehearsal after a purchase fails. |
| 0:50 | Match the request ID. **Evidence** shows the failed provider call, a configuration change and a later, unrelated support label change. The provider is healthy. The new checkout route returned HTTP 404. |
| 1:20 | On **Overview** point out the current and proposed revisions. Click **Approve and apply**. Kaval checks the previous routes without issuing a policy, then restores the verified revision. **Change applied** is an intermediate state. |
| 1:45 | Ask the judge to click **Retry payment** in the original Atlas tab. Match the policy ID in Kaval after three healthy checks. A different quote cannot verify this incident. |
| 2:15 | If time is up, finish here. For prepared evidence, select **Recorded drill** in the history menu and open **Release review**. Say that this was a previous run. Return to **Live session** before continuing. |

**Closing line** — “You saw the failed request, the approved change, and your original quote complete. Here's what keeps the same release from breaking it tomorrow.”

## Extended demo • 5–8 minutes

Stay on the same live incident after the retry.

1. In **Release review**, click **Prepare diff and run tests**. Show the incident number, two Git revisions, `routes.json`, the validator change and the regression test. Expand **Failed · Original**. The same tests run in two clean directories while the recovered site stays available.
2. Review the HTTP 404 on the original and exit 0 on the correction. Download **Pull request draft** if useful. This is a local Git review. No remote PR is created.
3. Click **Approve and release**. Kaval checks that HEAD, the reviewed source and the regression suite still match, reruns the tests and activates the verified configuration with release validation enabled. An unrelated test failure or an edited checkout blocks the release.
4. Click **Try the faulty release again**. The new validator probes the original paths and refuses the bad release. Compare the running revision with the Atlas footer. Return to Atlas, choose **Start another quote**, and complete a fresh purchase. Show the new receipt under **Release decision**.
5. Open **Activity** to assign an owner, add a comment or attach a customer's failed request ID to the incident. Use **Find REQ-…** to locate a current or historical request. Download the **Postmortem** for the revisions, operator decisions, check counts, timings, receipt IDs and test output.

## If something goes wrong

- A blocked decision leaves the site broken. **Reopen decision** allows a new review. Proposals expire ten minutes after the first failure. Start a new rehearsal if the proposal expires.
- If the provider stops responding, the current revision changes, or the evidence is inconclusive, pause and assign an engineer. A stale graph or a successful command alone cannot prove a retry.
- If source tests fail, the rollback stays in place. Inspect the failing output before preparing a new candidate.
- If the original quote tab was closed, use a new rehearsal. A fresh purchase cannot substitute for the failed quote.
- The history menu includes a **Recorded drill** from a completed browser run, incident `INC-C0EFD2DC`. Its anonymized evidence is in [recording.json](../lab/recording.json). The support request `REQ-C4FC80DB` led to receipt `AT-713357A2`. The corrected revision `8f5b18f16146` rejected the original route and issued `AT-DC363191` on a fresh purchase. Keep a downloaded Markdown postmortem open as a fallback if the local server stops.
- Rehearse once with the full setup and once with networking unavailable. Keep the presentation laptop awake. No cloud API, container runtime or live cluster is needed for the core flow.

## What happens behind the buttons

The login identifies the operator. Atlas is connected by the launcher through a private loopback service token. A real customer would need to install a telemetry connector, map releases to requests, grant explicit rights to a limited set of repair operations, and configure their own approval and deployment process. A ticket alone grants no access.

- **Detection** uses the purchase event, trace and response codes from the insurer. The monitor polls Atlas. Independent probes call both provider routes and the health endpoint once per second. The investigator receives service telemetry without a scenario label. A 24-sample baseline, repeated failures, a matching changed route, a failed request and a healthy provider are required for a rollback proposal.
- **Repair** restores only the previous verified route configuration. The insurer checks the run and revision, current route failures and proposed endpoints again before switching. Concurrent requests cannot change the release twice. The original quote key identifies a single policy in SQLite.
- **Prevention** uses a predefined correction for this failure class. The insurer creates isolated Git repositories in `.kaval/phase2/releases`. It tests the original and candidate using the same provider and test input. The reviewed version switches the running configuration and enables the tested contract check. Kaval does not execute arbitrary user code or publish a GitHub release.
- **Scope** is one connected insurer, one active incident per rehearsal, two configurable routes and a local approval process. Both decisions can be made by one approver. A fresh rehearsal deliberately starts with the old validator. Historical incidents never authorize a new rollback.
- **Data** stays under `.kaval/phase2` by default, including test quotes, incident records and local credentials. Keep this ignored directory out of version control. The independent insurer uses its own lightweight request telemetry. The original Kubernetes connector remains separate.

## Evaluation and market questions

**What can we demonstrate that a log summary cannot?** Ask the judge to choose an affected quote, verify the exact receipt after repair and challenge the reviewed release. Present this as a testable product promise. Other incident tools already offer response automation. Avoid claims of uniqueness or faster recovery without a comparison.

Try **Blind drill** for a random route plus a misleading newer storefront change, or **Two independent failures** for simultaneous bad routes. **Evaluation** compares a most-recent-change guess and the Kaval rules result on the same captured window. The simple guess picks the newer support label. The business panel counts each affected premium once and removes it on recovery. It measures estimated test value at risk.

For an optional Gemini comparison, configure `GEMINI_API_KEY` before launch. **Compare with Gemini** sends test logs and selected evidence to the model. Offline runs use local rules. An unavailable comparison is not a measured result. Keep real customer data out of the demo.

For a timed comparison, prepare an unseen incident, select **Set up unassisted** or **Set up assisted** and hand over the screen before **Open evidence**. Use different unseen windows for repeat participants and alternate order. The service selection is a proxy for the first repair decision. The timer stops at the first correct answer or **Pass**. Wrong first moves and misses are counted separately. Scores use the rule-derived routes as the reference, so confirm the ground truth from the underlying release history before presenting results. Participants are not authenticated research subjects. Automated tests in temporary storage are excluded from the dashboard.

## Verification

```sh
npm test
npm run test:phase2
npm run lint
npx tsc --noEmit
npm run build
```

The integration suite starts its own local services and Git directories, runs the checkout twice with different faults, checks permissions, duplicate submissions, stale approvals, wrong first choices, changed source, receipt matching, regression tests, prevention and read-only history. Allow about 75 seconds for the real sampling windows.
