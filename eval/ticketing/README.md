# Independent checks

Before the first run, write down the chosen duration, minimum safe duration (30 s), expected seat owner and expected outcome. The tester can choose a new value without telling the presenter. Use a second tab with its own booking key.

| Case | Expected observation |
| --- | --- |
| Healthy 300 s, confirm promptly | One ticket. No incident. |
| Early expiry at 3 s | Same booking and failed release in both views. No payment or ticket. |
| Healthy but deliberately slow customer | Expiry alone cannot authorize repair. |
| Observer or missing grant | No write or version change. |
| Restore while two customers want B12 | Existing owner keeps the seat. New holds use 300 s. The accessibility label survives. |
| Verification booking | No effect on public inventory or recovery counts. |
| A and B expire, only B retries | One pending and one recovered. Repeated confirmations cannot inflate recovery. |
| A chooses another seat | One rebooking linked to A. |
| Different unsafe value after release | Rejected by the normal publisher. Active revision is unchanged. 30 s is accepted. |
| Atlas stays healthy | Ticketing incidents and receipts never appear in Atlas. |

Record the run ID, first decision, wrong attempts, timeouts, time to first correct action, expected result, observed result and sample size. Check the real release and response. Avoid drawing comparative conclusions from one rehearsal.
