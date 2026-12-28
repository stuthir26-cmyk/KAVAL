import { readdirSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  base,
  port,
  call,
  check,
  home,
  internal,
  listen,
  read,
} from "../shared";
import {
  diagnosed,
  incidentFor,
  proposed,
  verified,
  outcomes,
} from "./contract";
import { fixtureFor } from "./correction";
import { suggest } from "./proposal";
import { compareDelay } from "./server/booking";
import type { Snapshot } from "./server";
const shop = base + (port + 3);
const endpoint = shop + "/internal";
function history() {
  return readdirSync(home)
    .filter((f) => /^NIGHT-[A-F0-9]{8}\.json$/.test(f))
    .map((f) => {
      const { state: s } = JSON.parse(
        readFileSync(join(home, f), "utf8"),
      ) as Snapshot;
      const a = diagnosed(s);
      return {
        run: s.run,
        at: s.baseline.at,
        incident: a ? incidentFor(a) : undefined,
        released: s.released?.version,
        verified: verified(s),
        outcomes: outcomes(s),
      };
    })
    .sort((a, b) => b.at - a.at)
    .slice(0, 10);
}
// Persist the incident in Kaval even when no dashboard tab is open.
function observe({ state }: Snapshot) {
  const first = state.paired ? diagnosed(state) : undefined;
  if (!first) return;
  const path = join(home, "detected-" + state.run + ".json");
  if (!existsSync(path)) {
    const evidence = {
      actor: "Kaval monitor",
      action:
        incidentFor(first) + " · early expiry correlated with " + first.version,
      at: Date.now(),
    };
    writeFileSync(path, JSON.stringify(evidence));
  }
  return {
    first,
    entry: JSON.parse(
      readFileSync(path, "utf8"),
    ) as (typeof state.audit)[number],
  };
}
let reading = false;
setInterval(async () => {
  if (reading) return;
  reading = true;
  try {
    observe(await call<Snapshot>(endpoint));
  } catch {
    /* Service startup or restart. The UI does its own live read and reports failures. */
  } finally {
    reading = false;
  }
}, 900).unref();
function view({ state, review }: Snapshot) {
  const detection = observe({ state, review });
  const first = detection?.first;
  if (detection)
    state.audit = [...state.audit, detection.entry].sort((a, b) => a.at - b.at);
  const prFile = join(home, "ticket-review-link.json");
  const pr = existsSync(prFile)
    ? JSON.parse(readFileSync(prFile, "utf8"))
    : {
        number: 5,
        base: "3ef99ff228c33b48",
        head: "50b4775975508c44",
        run: "NIGHT-2826C0B3",
      };
  const draft =
    pr &&
    review &&
    pr.head === review.head &&
    pr.base === review.base &&
    Number.isSafeInteger(pr.number) &&
    pr.number > 0
      ? {
          url: "https://github.com/stuthir26-cmyk/KAVAL/pull/" + pr.number,
          number: pr.number,
          sameRun: pr.run === state.run,
        }
      : undefined;
  return {
    shop,
    replay:
      first && state.failed
        ? compareDelay(state.failed, state.baseline, first)
        : undefined,
    draft,
    state,
    review,
    proposal: proposed(state),
    incident: first && incidentFor(first),
    first,
    verified: verified(state),
    outcomes: outcomes(state),
    history: history(),
  };
}
export type NightView = ReturnType<typeof view>;
let busy = false;
listen(base + (port + 4), async (req, _res, path) => {
  internal(req);
  check(path === "/" && req.method === "POST", "Unknown route", 404);
  const { op, actor, role, run, version, input } = await read(req);
  if (op === "view") return view(await call<Snapshot>(endpoint));
  check(role === "approver" && actor, "Approver access required", 403);
  check(!busy, "Another action is in progress.");
  busy = true;
  try {
    const snapshot = await call<Snapshot>(endpoint);
    const s = snapshot.state;
    check(
      run === s.run && version === s.active.version,
      "Stale run or release.",
    );
    let data = input;
    if (op === "prepare") {
      const a = diagnosed(s);
      check(
        a && s.failed && verified(s) && !s.released,
        "Verify recovery first.",
      );
      const fixture = fixtureFor(s.failed, a.at - a.created, input?.alternate);
      data = { alternate: fixture.alternate, ...(await suggest(fixture)) };
    }
    return view(
      await call<Snapshot>(
        endpoint,
        { op, actor, run, version, input: data },
        12000,
      ),
    );
  } finally {
    busy = false;
  }
});
